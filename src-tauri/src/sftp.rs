//! Transfert de fichiers SFTP, sur la même connexion que le terminal SSH.

use std::time::UNIX_EPOCH;

use russh_sftp::client::SftpSession;
use serde::Serialize;
use tokio::io::AsyncWriteExt;

use crate::ssh::SshHandle;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_link: bool,
    pub size: u64,
    /// Secondes depuis 1970
    pub modified: Option<u64>,
}

fn err(e: impl std::fmt::Display) -> String {
    format!("SFTP : {e}")
}

pub async fn open(handle: &SshHandle) -> Result<SftpSession, String> {
    let channel = handle.lock().await.channel_open_session().await.map_err(err)?;
    channel.request_subsystem(true, "sftp").await.map_err(err)?;
    SftpSession::new(channel.into_stream()).await.map_err(err)
}

pub fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') { format!("{dir}{name}") } else { format!("{dir}/{name}") }
}

pub async fn home(sftp: &SftpSession) -> Result<String, String> {
    Ok(sftp.canonicalize(".").await.map_err(err)?.to_string())
}

pub async fn list(sftp: &SftpSession, path: &str) -> Result<(String, Vec<Entry>), String> {
    let path = sftp.canonicalize(path).await.map_err(err)?.to_string();
    let mut out: Vec<Entry> = sftp
        .read_dir(path.as_str())
        .await
        .map_err(err)?
        .filter(|e| { let n = e.file_name(); n != "." && n != ".." })
        .map(|e| {
            let m = e.metadata();
            let name = e.file_name().to_string();
            Entry {
                path: join(&path, &name),
                name,
                is_dir: m.is_dir(),
                is_link: m.is_symlink(),
                size: m.len(),
                modified: m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()),
            }
        })
        .collect();
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok((path, out))
}

pub async fn download(sftp: &SftpSession, remote: &str, local: &str) -> Result<u64, String> {
    let mut src = sftp.open(remote).await.map_err(err)?;
    let mut dst = tokio::fs::File::create(local).await.map_err(|e| e.to_string())?;
    let n = tokio::io::copy(&mut src, &mut dst).await.map_err(err)?;
    dst.flush().await.map_err(|e| e.to_string())?;
    Ok(n)
}

pub async fn upload(sftp: &SftpSession, local: &str, remote_dir: &str) -> Result<u64, String> {
    let name = std::path::Path::new(local).file_name().and_then(|n| n.to_str()).ok_or("Nom de fichier invalide.")?;
    let meta = tokio::fs::metadata(local).await.map_err(|e| e.to_string())?;
    if meta.is_dir() {
        return Err(format!("« {name} » est un dossier : seuls les fichiers peuvent être envoyés pour l'instant."));
    }
    let mut src = tokio::fs::File::open(local).await.map_err(|e| e.to_string())?;
    let mut dst = sftp.create(join(remote_dir, name)).await.map_err(err)?;
    let n = tokio::io::copy(&mut src, &mut dst).await.map_err(err)?;
    dst.shutdown().await.map_err(err)?;
    Ok(n)
}

pub async fn remove(sftp: &SftpSession, path: &str, is_dir: bool) -> Result<(), String> {
    if is_dir { sftp.remove_dir(path).await } else { sftp.remove_file(path).await }.map_err(err)
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::ssh::{connect, SshTarget};
    use tauri::ipc::Channel;

    /// `cargo test -- --ignored sftp_live` (serveur SSH de test sur 127.0.0.1:2222)
    #[tokio::test]
    #[ignore]
    async fn sftp_live_roundtrip() {
        let target = SshTarget {
            host: "127.0.0.1".into(), port: 2222, username: "tester".into(), password: Some("Test1234!".into()),
            private_key: None, known_fingerprint: None, keepalive_secs: 0, timeout_secs: 10, use_agent: false,
        };
        let c = connect(target, None, 80, 24, Channel::new(|_| Ok(()))).await.unwrap();
        let sftp = open(&c.handle).await.unwrap();
        let home = home(&sftp).await.unwrap();
        assert_eq!(home, "/home/tester");
        let dir = tempfile::tempdir().unwrap();
        let local = dir.path().join("essai-sftp.txt");
        std::fs::write(&local, "bonjour LoggedIn").unwrap();
        assert_eq!(upload(&sftp, local.to_str().unwrap(), &home).await.unwrap(), 16);
        let (_, entries) = list(&sftp, &home).await.unwrap();
        assert!(entries.iter().any(|e| e.name == "essai-sftp.txt" && e.size == 16));
        assert!(entries.iter().any(|e| e.name == ".ssh" && e.is_dir));
        let back = dir.path().join("retour.txt");
        download(&sftp, &join(&home, "essai-sftp.txt"), back.to_str().unwrap()).await.unwrap();
        assert_eq!(std::fs::read_to_string(back).unwrap(), "bonjour LoggedIn");
        remove(&sftp, &join(&home, "essai-sftp.txt"), false).await.unwrap();
    }
}
