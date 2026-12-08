//! Terminal SSH intégré (client russh).
//!
//! Chaque session tourne dans sa propre tâche tokio. L'interface envoie les
//! frappes clavier et les redimensionnements ; la tâche renvoie la sortie du
//! serveur par un canal IPC Tauri.
//! L'empreinte du serveur est mémorisée à la première connexion (TOFU) puis
//! vérifiée à chaque connexion suivante.

use std::{sync::Arc, time::Duration};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use russh::{
    client,
    keys::{decode_secret_key, HashAlg, PrivateKeyWithHashAlg},
    ChannelMsg, Disconnect,
};
use serde::Serialize;
use tauri::ipc::Channel;
use tokio::sync::{mpsc, Mutex as AsyncMutex};

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SshEvent {
    /// Données du serveur, encodées en base64.
    Data { data: String },
    /// La session est fermée.
    Closed { reason: Option<String> },
}

pub enum SshInput {
    Data(Vec<u8>),
    Resize(u32, u32),
    Close,
}

pub struct SshTarget {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Option<String>,
    pub private_key: Option<String>,
    /// Empreinte connue du serveur, si on s'y est déjà connecté.
    pub known_fingerprint: Option<String>,
    /// Intervalle de keepalive en secondes (0 = désactivé).
    pub keepalive_secs: u64,
    /// Délai maximal de connexion en secondes.
    pub timeout_secs: u64,
}

#[derive(Debug)]
pub enum ConnectError {
    HostKeyMismatch { expected: String, got: String },
    Auth,
    Other(String),
}

impl std::fmt::Display for ConnectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ConnectError::HostKeyMismatch { expected, got } => write!(
                f,
                "⚠️ L'empreinte du serveur a changé ! Attendue : {expected}, reçue : {got}. \
                 Connexion refusée (risque d'interception). Si le serveur a été réinstallé, \
                 réinitialisez son empreinte dans la fiche de la connexion."
            ),
            ConnectError::Auth => write!(f, "Authentification refusée : vérifiez l'utilisateur, le mot de passe ou la clé."),
            ConnectError::Other(e) => write!(f, "{e}"),
        }
    }
}

pub struct Handler {
    expected: Option<String>,
    seen: Arc<std::sync::Mutex<Option<String>>>,
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let fp = match key {
            russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256),
            russh::keys::PublicKeyOrCertificate::Certificate(cert) => cert.public_key().fingerprint(HashAlg::Sha256),
        }
        .to_string();
        *self.seen.lock().unwrap() = Some(fp.clone());
        Ok(self.expected.as_ref().is_none_or(|e| *e == fp))
    }
}

pub type SshHandle = Arc<AsyncMutex<client::Handle<Handler>>>;

pub struct Connected {
    pub fingerprint: String,
    pub input: mpsc::UnboundedSender<SshInput>,
    /// Connexion SSH, réutilisée pour ouvrir des canaux SFTP.
    pub handle: SshHandle,
}

pub async fn connect(target: SshTarget, cols: u32, rows: u32, events: Channel<SshEvent>) -> Result<Connected, ConnectError> {
    let seen = Arc::new(std::sync::Mutex::new(None));
    let handler = Handler { expected: target.known_fingerprint.clone(), seen: seen.clone() };
    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: (target.keepalive_secs > 0).then(|| Duration::from_secs(target.keepalive_secs)),
        ..Default::default()
    });

    let addr = (target.host.as_str(), target.port);
    let connecting = tokio::time::timeout(Duration::from_secs(target.timeout_secs.clamp(3, 120)), client::connect(config, addr, handler));
    let mut session = match connecting.await {
        Err(_) => return Err(ConnectError::Other(format!("Délai dépassé en se connectant à {}:{}.", target.host, target.port))),
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            let got = seen.lock().unwrap().clone();
            return Err(match (target.known_fingerprint, got) {
                (Some(expected), Some(got)) if expected != got => ConnectError::HostKeyMismatch { expected, got },
                _ => ConnectError::Other(format!("Connexion impossible à {}:{} : {e}", target.host, target.port)),
            });
        }
    };
    let fingerprint = seen.lock().unwrap().clone().unwrap_or_default();

    if !authenticate(&mut session, &target).await? {
        return Err(ConnectError::Auth);
    }

    let channel = session.channel_open_session().await.map_err(|e| ConnectError::Other(e.to_string()))?;
    channel
        .request_pty(false, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|e| ConnectError::Other(e.to_string()))?;
    channel.request_shell(false).await.map_err(|e| ConnectError::Other(e.to_string()))?;

    let (tx, mut rx) = mpsc::unbounded_channel::<SshInput>();
    let session = Arc::new(AsyncMutex::new(session));
    let handle = session.clone();
    tokio::spawn(async move {
        let mut channel = channel;
        let reason = loop {
            tokio::select! {
                msg = channel.wait() => match msg {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        let _ = events.send(SshEvent::Data { data: B64.encode(&data[..]) });
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => break Some(format!("Session terminée (code {exit_status})")),
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break None,
                    _ => {}
                },
                input = rx.recv() => match input {
                    Some(SshInput::Data(d)) => { let _ = channel.data(&d[..]).await; }
                    Some(SshInput::Resize(c, r)) => { let _ = channel.window_change(c, r, 0, 0).await; }
                    Some(SshInput::Close) | None => break None,
                },
            }
        };
        let _ = session.lock().await.disconnect(Disconnect::ByApplication, "", "fr").await;
        let _ = events.send(SshEvent::Closed { reason });
    });

    Ok(Connected { fingerprint, input: tx, handle })
}

async fn authenticate(session: &mut client::Handle<Handler>, t: &SshTarget) -> Result<bool, ConnectError> {
    let err = |e: russh::Error| ConnectError::Other(e.to_string());

    // 1. Clé privée (le mot de passe sert de phrase de passe si la clé est chiffrée).
    if let Some(pem) = t.private_key.as_deref().filter(|k| !k.trim().is_empty()) {
        let key = decode_secret_key(pem, t.password.as_deref())
            .map_err(|e| ConnectError::Other(format!("Clé privée illisible : {e}")))?;
        let hash = session.best_supported_rsa_hash().await.map_err(err)?.flatten();
        let res = session
            .authenticate_publickey(&t.username, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
            .map_err(err)?;
        if res.success() {
            return Ok(true);
        }
    }

    let Some(password) = t.password.as_deref().filter(|p| !p.is_empty()) else {
        return Ok(false);
    };

    // 2. Mot de passe.
    if session.authenticate_password(&t.username, password).await.map_err(err)?.success() {
        return Ok(true);
    }

    // 3. Keyboard-interactive (certains serveurs n'acceptent que cette méthode).
    let mut res = session
        .authenticate_keyboard_interactive_start(&t.username, None)
        .await
        .map_err(err)?;
    for _ in 0..5 {
        match res {
            client::KeyboardInteractiveAuthResponse::Success => return Ok(true),
            client::KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(false),
            client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                let answers = prompts.iter().map(|_| password.to_string()).collect();
                res = session.authenticate_keyboard_interactive_respond(answers).await.map_err(err)?;
            }
        }
    }
    Ok(false)
}

/// Tests contre un vrai serveur SSH (lancés à la main) :
/// `LOGGEDIN_TEST_SSH=127.0.0.1:2222 cargo test -- --ignored ssh_live`
#[cfg(test)]
mod live_tests {
    use super::*;
    use std::sync::Mutex;

    fn target(password: Option<&str>, key: Option<String>, fp: Option<String>) -> SshTarget {
        let addr = std::env::var("LOGGEDIN_TEST_SSH").unwrap_or("127.0.0.1:2222".into());
        let (host, port) = addr.split_once(':').unwrap();
        SshTarget {
            host: host.into(),
            port: port.parse().unwrap(),
            username: "tester".into(),
            password: password.map(Into::into),
            private_key: key,
            known_fingerprint: fp,
            keepalive_secs: 30,
            timeout_secs: 10,
        }
    }

    async fn run_echo(t: SshTarget) -> Result<(String, String), ConnectError> {
        let out = Arc::new(Mutex::new(Vec::<u8>::new()));
        let sink = out.clone();
        let channel = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(j) = body {
                let v: serde_json::Value = serde_json::from_str(&j).unwrap();
                if let Some(d) = v["data"].as_str() {
                    sink.lock().unwrap().extend(B64.decode(d).unwrap());
                }
            }
            Ok(())
        });
        let c = connect(t, 80, 24, channel).await?;
        c.input.send(SshInput::Data(b"echo resultat-$((40+2))\n".to_vec())).unwrap();
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if String::from_utf8_lossy(&out.lock().unwrap()).contains("resultat-42") {
                break;
            }
        }
        c.input.send(SshInput::Close).unwrap();
        let text = String::from_utf8_lossy(&out.lock().unwrap()).to_string();
        Ok((c.fingerprint, text))
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_password_key_and_tofu() {
        // Mot de passe
        let (fp, text) = run_echo(target(Some("Test1234!"), None, None)).await.unwrap();
        assert!(fp.starts_with("SHA256:"), "{fp}");
        assert!(text.contains("resultat-42"), "{text}");
        // Empreinte connue et identique : accepté
        run_echo(target(Some("Test1234!"), None, Some(fp.clone()))).await.unwrap();
        // Empreinte différente : refusé
        let err = run_echo(target(Some("Test1234!"), None, Some("SHA256:faux".into()))).await.unwrap_err();
        assert!(matches!(err, ConnectError::HostKeyMismatch { .. }), "{err}");
        // Mauvais mot de passe
        let err = run_echo(target(Some("mauvais"), None, None)).await.unwrap_err();
        assert!(matches!(err, ConnectError::Auth), "{err}");
        // Clé privée chiffrée par phrase de passe
        let key = std::fs::read_to_string("/tmp/sshtest/userkey").unwrap();
        let (_, text) = run_echo(target(Some("phrase123"), Some(key), None)).await.unwrap();
        assert!(text.contains("resultat-42"), "{text}");
    }
}
