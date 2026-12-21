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
    /// Essayer les clés de l'agent SSH du système (OpenSSH, Pageant).
    pub use_agent: bool,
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
    /// Empreinte du bastion, s'il y en a un.
    pub jump_fingerprint: Option<String>,
    /// Session vers le bastion, gardée ouverte tant que la session passe par lui.
    pub jump: Option<Arc<client::Handle<Handler>>>,
    pub input: mpsc::UnboundedSender<SshInput>,
    /// Connexion SSH, réutilisée pour ouvrir des canaux SFTP.
    pub handle: SshHandle,
}

fn client_config(t: &SshTarget) -> Arc<client::Config> {
    Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: (t.keepalive_secs > 0).then(|| Duration::from_secs(t.keepalive_secs)),
        ..Default::default()
    })
}

/// Établit une session authentifiée vers `t`, directement ou à travers `via` (bastion).
/// Renvoie la session et l'empreinte du serveur.
async fn establish(t: &SshTarget, via: Option<&client::Handle<Handler>>) -> Result<(client::Handle<Handler>, String), ConnectError> {
    let seen = Arc::new(std::sync::Mutex::new(None));
    let handler = Handler { expected: t.known_fingerprint.clone(), seen: seen.clone() };
    let config = client_config(t);
    let timeout = Duration::from_secs(t.timeout_secs.clamp(3, 120));
    let timed_out = || ConnectError::Other(format!("Délai dépassé en se connectant à {}:{}.", t.host, t.port));
    let connecting = async {
        match via {
            None => client::connect(config, (t.host.as_str(), t.port), handler).await,
            Some(jump) => {
                // Canal « direct-tcpip » ouvert par le bastion vers la cible : le
                // chiffrement SSH reste de bout en bout entre ce PC et la cible.
                let channel = jump
                    .channel_open_direct_tcpip(t.host.clone(), u32::from(t.port), "127.0.0.1", 0)
                    .await?;
                client::connect_stream(config, channel.into_stream(), handler).await
            }
        }
    };
    let mut session = match tokio::time::timeout(timeout, connecting).await {
        Err(_) => return Err(timed_out()),
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            let got = seen.lock().unwrap().clone();
            return Err(match (t.known_fingerprint.clone(), got) {
                (Some(expected), Some(got)) if expected != got => ConnectError::HostKeyMismatch { expected, got },
                _ => ConnectError::Other(format!("Connexion impossible à {}:{} : {e}", t.host, t.port)),
            });
        }
    };
    let fingerprint = seen.lock().unwrap().clone().unwrap_or_default();
    if !authenticate(&mut session, t).await? {
        return Err(ConnectError::Auth);
    }
    Ok((session, fingerprint))
}

/// Préfixe les erreurs du bastion pour qu'on sache quel saut a échoué.
fn on_jump(e: ConnectError) -> ConnectError {
    match e {
        ConnectError::HostKeyMismatch { .. } => ConnectError::Other(format!("Bastion : {e}")),
        ConnectError::Auth => ConnectError::Other("Bastion : authentification refusée, vérifiez sa fiche.".into()),
        ConnectError::Other(m) => ConnectError::Other(format!("Bastion : {m}")),
    }
}

pub async fn connect(
    target: SshTarget,
    jump: Option<SshTarget>,
    cols: u32,
    rows: u32,
    events: Channel<SshEvent>,
) -> Result<Connected, ConnectError> {
    let (jump_session, jump_fingerprint) = match &jump {
        Some(j) => {
            let (s, fp) = establish(j, None).await.map_err(on_jump)?;
            (Some(Arc::new(s)), Some(fp))
        }
        None => (None, None),
    };
    let (session, fingerprint) = establish(&target, jump_session.as_deref()).await?;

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

    Ok(Connected { fingerprint, jump_fingerprint, jump: jump_session, input: tx, handle })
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

    // 2. Agent SSH du système (sans transfert d'agent vers le serveur).
    if t.use_agent && agent_auth(session, &t.username).await {
        return Ok(true);
    }

    let Some(password) = t.password.as_deref().filter(|p| !p.is_empty()) else {
        return Ok(false);
    };

    // 3. Mot de passe.
    if session.authenticate_password(&t.username, password).await.map_err(err)?.success() {
        return Ok(true);
    }

    // 4. Keyboard-interactive (certains serveurs n'acceptent que cette méthode).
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

/// Nombre maximal de clés de l'agent proposées : les serveurs coupent souvent
/// après 6 essais (MaxAuthTries), il faut garder une place pour le mot de passe.
const AGENT_MAX_KEYS: usize = 4;

/// Authentification par l'agent SSH du système : l'agent OpenSSH (tube nommé
/// sous Windows, `SSH_AUTH_SOCK` ailleurs), puis Pageant sous Windows.
/// Les clés privées restent dans l'agent : seules des signatures sont demandées.
async fn agent_auth(session: &mut client::Handle<Handler>, user: &str) -> bool {
    use russh::keys::agent::client::AgentClient;
    #[cfg(windows)]
    {
        if let Ok(mut a) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
            && try_agent(session, user, &mut a).await
        {
            return true;
        }
        if let Ok(mut a) = AgentClient::connect_pageant().await
            && try_agent(session, user, &mut a).await
        {
            return true;
        }
    }
    #[cfg(unix)]
    if let Ok(mut a) = AgentClient::connect_env().await
        && try_agent(session, user, &mut a).await
    {
        return true;
    }
    false
}

async fn try_agent<S>(session: &mut client::Handle<Handler>, user: &str, agent: &mut russh::keys::agent::client::AgentClient<S>) -> bool
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send,
{
    use russh::keys::agent::AgentIdentity;
    let Ok(Ok(ids)) = tokio::time::timeout(Duration::from_secs(5), agent.request_identities()).await else {
        return false;
    };
    let hash = session.best_supported_rsa_hash().await.ok().flatten().flatten();
    let keys = ids.into_iter().filter_map(|id| match id {
        AgentIdentity::PublicKey { key, .. } => Some(key),
        _ => None,
    });
    for key in keys.take(AGENT_MAX_KEYS) {
        match session.authenticate_publickey_with(user, key, hash, agent).await {
            Ok(r) if r.success() => return true,
            Ok(_) => {}
            Err(_) => return false,
        }
    }
    false
}

/// Clé générée : privée au format OpenSSH, publique sur une ligne (authorized_keys).
pub struct GeneratedKey {
    pub private_key: zeroize::Zeroizing<String>,
    pub public_key: String,
    pub fingerprint: String,
}

/// Génère une paire de clés Ed25519 à partir de l'aléa du système.
pub fn generate_key(comment: &str) -> Result<GeneratedKey, String> {
    use rand::RngCore;
    use russh::keys::ssh_key::{private::Ed25519Keypair, LineEnding, PrivateKey};
    let comment: String = comment.chars().filter(|c| !c.is_control()).take(100).collect();
    let mut seed = zeroize::Zeroizing::new([0u8; 32]);
    rand::rngs::OsRng.fill_bytes(&mut *seed);
    let mut key = PrivateKey::from(Ed25519Keypair::from_seed(&seed));
    key.set_comment(comment.trim());
    let private_key = key.to_openssh(LineEnding::LF).map_err(|e| e.to_string())?;
    Ok(GeneratedKey {
        private_key: zeroize::Zeroizing::new(private_key.to_string()),
        public_key: key.public_key().to_openssh().map_err(|e| e.to_string())?,
        fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
    })
}

/// Clé publique (ligne authorized_keys) d'une clé privée enregistrée.
pub fn public_key_of(pem: &str, passphrase: Option<&str>) -> Result<String, String> {
    let key = decode_secret_key(pem, passphrase).map_err(|e| format!("Clé privée illisible : {e}"))?;
    key.public_key().to_openssh().map_err(|e| e.to_string())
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
            use_agent: false,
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
        let c = connect(t, None, 80, 24, channel).await?;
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

    /// Rebond : la cible est jointe à travers le bastion (ici le même serveur).
    #[cfg(unix)] // ssh-agent et droits Unix : test réservé au serveur de test Linux.
    #[tokio::test]
    #[ignore]
    async fn ssh_live_agent_and_generated_key() {
        // Clé générée, autorisée chez tester, chargée dans un ssh-agent de test.
        let k = generate_key("test agent").unwrap();
        assert_eq!(public_key_of(&k.private_key, None).unwrap(), k.public_key);
        let dir = tempfile::tempdir().unwrap();
        let key_path = dir.path().join("id");
        std::fs::write(&key_path, k.private_key.as_bytes()).unwrap();
        std::fs::set_permissions(&key_path, std::os::unix::fs::PermissionsExt::from_mode(0o600)).unwrap();
        let auth = "/home/tester/.ssh/authorized_keys";
        let before = std::fs::read_to_string(auth).unwrap_or_default();
        std::fs::write(auth, format!("{before}{}\n", k.public_key)).unwrap();
        let sock = dir.path().join("agent.sock");
        let mut agent = std::process::Command::new("ssh-agent").arg("-D").arg("-a").arg(&sock).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(500));
        let added = std::process::Command::new("ssh-add").arg(&key_path).env("SSH_AUTH_SOCK", &sock).status().unwrap();
        assert!(added.success());
        unsafe { std::env::set_var("SSH_AUTH_SOCK", &sock) };

        let mut t = target(None, None, None);
        t.use_agent = true;
        let res = run_echo(t).await;
        let mut t = target(None, None, None);
        t.use_agent = false;
        let without = run_echo(t).await;

        let _ = agent.kill();
        let _ = agent.wait();
        std::fs::write(auth, before).unwrap();
        assert!(res.unwrap().1.contains("resultat-42"), "l'agent doit authentifier");
        assert!(matches!(without, Err(ConnectError::Auth)));
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_through_jump_host() {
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
        let jump = target(Some("Test1234!"), None, None);
        let c = connect(target(Some("Test1234!"), None, None), Some(jump), 80, 24, channel).await.unwrap();
        assert!(c.jump_fingerprint.as_deref().is_some_and(|f| f.starts_with("SHA256:")));
        c.input.send(SshInput::Data(b"echo via-bastion-$((6*7)) $SSH_CLIENT\n".to_vec())).unwrap();
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if String::from_utf8_lossy(&out.lock().unwrap()).contains("via-bastion-42") {
                break;
            }
        }
        let text = String::from_utf8_lossy(&out.lock().unwrap()).to_string();
        assert!(text.contains("via-bastion-42"), "{text}");
        // Mauvais mot de passe sur le bastion : erreur explicite.
        let channel = Channel::new(|_| Ok(()));
        let err = connect(target(Some("Test1234!"), None, None), Some(target(Some("mauvais"), None, None)), 80, 24, channel)
            .await
            .err()
            .unwrap();
        assert!(err.to_string().starts_with("Bastion"), "{err}");
    }
}
