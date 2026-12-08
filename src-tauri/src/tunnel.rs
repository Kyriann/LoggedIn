//! Redirections de ports locales (équivalent de `ssh -L`) sur une session SSH ouverte.

use serde::Serialize;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

use crate::model::Tunnel;
use crate::ssh::SshHandle;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
    /// Message d'erreur si le port local n'a pas pu être ouvert.
    pub error: Option<String>,
}

/// Ouvre les ports locaux. Les tâches renvoyées s'arrêtent quand on les annule (fermeture de session).
pub async fn start(handle: SshHandle, tunnels: &[Tunnel]) -> (Vec<TunnelStatus>, Vec<JoinHandle<()>>) {
    let mut statuses = Vec::new();
    let mut tasks = Vec::new();
    for t in tunnels {
        let mut status = TunnelStatus { local_port: t.local_port, remote_host: t.remote_host.clone(), remote_port: t.remote_port, error: None };
        // Uniquement sur la boucle locale : le tunnel n'est pas exposé au réseau.
        match TcpListener::bind(("127.0.0.1", t.local_port)).await {
            Ok(listener) => tasks.push(tokio::spawn(serve(listener, handle.clone(), t.remote_host.clone(), t.remote_port))),
            Err(e) => status.error = Some(format!("port {} indisponible ({e})", t.local_port)),
        }
        statuses.push(status);
    }
    (statuses, tasks)
}

async fn serve(listener: TcpListener, handle: SshHandle, host: String, port: u16) {
    while let Ok((mut socket, peer)) = listener.accept().await {
        let handle = handle.clone();
        let host = host.clone();
        tokio::spawn(async move {
            let channel = {
                let h = handle.lock().await;
                h.channel_open_direct_tcpip(host, u32::from(port), peer.ip().to_string(), u32::from(peer.port())).await
            };
            if let Ok(channel) = channel {
                let mut stream = channel.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut socket, &mut stream).await;
            }
        });
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::ssh::{connect, SshTarget};
    use tauri::ipc::Channel;
    use tokio::io::AsyncReadExt;

    /// Nécessite le serveur SSH de test : `cargo test -- --ignored live`
    #[tokio::test]
    #[ignore]
    async fn tunnel_live_forwards_tcp() {
        let target = SshTarget {
            host: "127.0.0.1".into(),
            port: 2222,
            username: "tester".into(),
            password: Some("Test1234!".into()),
            private_key: None,
            known_fingerprint: None,
            keepalive_secs: 30,
            timeout_secs: 10,
            use_agent: false,
        };
        let c = connect(target, None, 80, 24, Channel::new(|_| Ok(()))).await.unwrap();
        // Tunnel vers le serveur SSH lui-même : on doit lire sa bannière.
        let tunnels = [Tunnel { local_port: 18022, remote_host: "127.0.0.1".into(), remote_port: 2222 }];
        let (status, tasks) = start(c.handle.clone(), &tunnels).await;
        assert!(status[0].error.is_none(), "{:?}", status[0].error);
        let mut s = tokio::net::TcpStream::connect("127.0.0.1:18022").await.unwrap();
        let mut buf = [0u8; 64];
        let n = tokio::time::timeout(std::time::Duration::from_secs(5), s.read(&mut buf)).await.unwrap().unwrap();
        assert!(String::from_utf8_lossy(&buf[..n]).starts_with("SSH-2.0"));
        // Un second tunnel sur le même port échoue proprement.
        let (again, _) = start(c.handle.clone(), &tunnels).await;
        assert!(again[0].error.is_some());
        tasks.iter().for_each(|t| t.abort());
    }
}
