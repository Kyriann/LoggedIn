//! Modèle de données : dossiers, connexions, protocoles.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Rdp,
    Ssh,
    Vnc,
    /// Console web (iLO, iDRAC, IPMI, routeurs…) affichée dans l'onglet.
    Web,
    /// Terminal Telnet (non chiffré : équipements anciens, switchs…).
    Telnet,
    /// Port série local (COM3, /dev/ttyUSB0) : l'hôte est le nom du port.
    Serial,
}

impl Protocol {
    pub fn default_port(self) -> u16 {
        match self {
            Protocol::Rdp => 3389,
            Protocol::Ssh => 22,
            Protocol::Vnc => 5900,
            Protocol::Web => 443,
            Protocol::Telnet => 23,
            Protocol::Serial => 0,
        }
    }

    /// Reconnaît aussi les noms utilisés par mRemoteNG (RDP, SSH2, VNC…).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "rdp" => Some(Protocol::Rdp),
            "ssh" | "ssh1" | "ssh2" => Some(Protocol::Ssh),
            "vnc" => Some(Protocol::Vnc),
            "web" | "http" | "https" => Some(Protocol::Web),
            "telnet" => Some(Protocol::Telnet),
            "serial" => Some(Protocol::Serial),
            _ => None,
        }
    }
}

/// Connexion telle que stockée dans le coffre (mot de passe inclus).
/// Son `Debug` masque les secrets : rien ne doit finir en clair dans un journal.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    /// Clé privée SSH (contenu PEM/OpenSSH), stockée chiffrée dans le coffre.
    #[serde(default)]
    pub private_key: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    /// Identifiants partagés utilisés à la place de username / password / clé.
    #[serde(default)]
    pub credential_id: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    /// Redirections de ports locales ouvertes avec la session SSH.
    #[serde(default)]
    pub tunnels: Vec<Tunnel>,
    /// Connexion SSH du coffre servant de bastion (rebond, comme ProxyJump).
    #[serde(default)]
    pub jump_id: Option<String>,
    /// Adresse MAC pour le Wake-on-LAN (AA:BB:CC:DD:EE:FF).
    #[serde(default)]
    pub mac: Option<String>,
    /// Vitesse du port série en bauds.
    #[serde(default)]
    pub baud: Option<u32>,
}

/// Redirection de port locale : 127.0.0.1:local_port → remote_host:remote_port (vu du serveur SSH).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tunnel {
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

/// Identifiants partagés : un même compte réutilisé par plusieurs connexions.
/// Son `Debug` masque les secrets.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Credential {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub private_key: Option<String>,
}

/// Remplace un secret par une mention, pour `Debug`.
fn masked(secret: &Option<String>) -> &'static str {
    if secret.is_some() { "Some(<masqué>)" } else { "None" }
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("username", &self.username)
            .field("password", &format_args!("{}", masked(&self.password)))
            .field("private_key", &format_args!("{}", masked(&self.private_key)))
            .finish()
    }
}

impl std::fmt::Debug for Connection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Connection")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("protocol", &self.protocol)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &format_args!("{}", masked(&self.password)))
            .field("private_key", &format_args!("{}", masked(&self.private_key)))
            .field("credential_id", &self.credential_id)
            .field("jump_id", &self.jump_id)
            .finish_non_exhaustive()
    }
}

impl Drop for Credential {
    fn drop(&mut self) {
        if let Some(p) = self.password.as_mut() {
            p.zeroize();
        }
        if let Some(k) = self.private_key.as_mut() {
            k.zeroize();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialView {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub has_password: bool,
    pub has_private_key: bool,
    pub used_by: usize,
}

/// Pas de `Debug` : mot de passe en clair.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialInput {
    pub id: Option<String>,
    pub name: String,
    pub username: Option<String>,
    /// `None` : conserver ; `Some("")` : effacer.
    pub password: Option<String>,
    pub private_key: Option<String>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(p) = self.password.as_mut() {
            p.zeroize();
        }
        if let Some(k) = self.private_key.as_mut() {
            k.zeroize();
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub connections: Vec<Connection>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultData {
    pub folders: Vec<Folder>,
    /// Empreintes SSH connues, par « hôte:port ».
    #[serde(default)]
    pub known_hosts: HashMap<String, String>,
    #[serde(default)]
    pub credentials: Vec<Credential>,
    #[serde(default)]
    pub snippets: Vec<Snippet>,
    /// Journal des connexions (les plus récentes à la fin), chiffré avec le reste du coffre.
    #[serde(default)]
    pub history: Vec<LogEntry>,
}

/// Nombre maximal d'entrées gardées dans le journal.
pub const HISTORY_MAX: usize = 1000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogEvent {
    Opened,
    Failed,
    Closed,
}

/// Une ligne du journal des connexions.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// Secondes depuis le 1er janvier 1970 (UTC).
    pub at: u64,
    pub connection_id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub event: LogEvent,
    pub detail: Option<String>,
}

impl VaultData {
    /// Ajoute une entrée au journal, en ne gardant que les `HISTORY_MAX` dernières.
    pub fn log(&mut self, c: &Connection, event: LogEvent, detail: Option<String>) {
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        self.history.push(LogEntry {
            at,
            connection_id: c.id.clone(),
            name: c.name.clone(),
            protocol: c.protocol,
            host: c.host.clone(),
            port: c.port,
            username: c.username.clone(),
            event,
            detail,
        });
        if self.history.len() > HISTORY_MAX {
            let extra = self.history.len() - HISTORY_MAX;
            self.history.drain(..extra);
        }
    }
}

/// Commande enregistrée, envoyée au terminal d'un clic.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
}

/// Vue envoyée à l'interface : le mot de passe ne quitte jamais le cœur Rust.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub description: Option<String>,
    pub has_password: bool,
    pub has_private_key: bool,
    /// Empreinte SSH mémorisée (SSH uniquement).
    pub fingerprint: Option<String>,
    pub credential_id: Option<String>,
    pub credential_name: Option<String>,
    pub favorite: bool,
    pub tunnels: Vec<Tunnel>,
    pub jump_id: Option<String>,
    pub jump_name: Option<String>,
    pub mac: Option<String>,
    pub baud: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    pub id: String,
    pub name: String,
    pub connections: Vec<ConnectionView>,
}

impl ConnectionView {
    /// `c` doit être la connexion résolue (identifiants partagés appliqués).
    pub fn new(c: &Connection, data: &VaultData) -> Self {
        let known_hosts = &data.known_hosts;
        let credential_name = c.credential_id.as_ref().and_then(|id| data.credentials.iter().find(|k| &k.id == id)).map(|k| k.name.clone());
        ConnectionView {
            credential_id: c.credential_id.clone(),
            credential_name,
            id: c.id.clone(),
            name: c.name.clone(),
            protocol: c.protocol,
            host: c.host.clone(),
            port: c.port,
            username: c.username.clone(),
            description: c.description.clone(),
            has_password: c.password.as_deref().is_some_and(|p| !p.is_empty()),
            has_private_key: c.private_key.as_deref().is_some_and(|p| !p.trim().is_empty()),
            fingerprint: known_hosts.get(&host_key(&c.host, c.port)).cloned(),
            favorite: c.favorite,
            tunnels: c.tunnels.clone(),
            jump_id: c.jump_id.clone(),
            mac: c.mac.clone(),
            baud: c.baud,
            jump_name: c.jump_id.as_deref().and_then(|id| data.find(id)).map(|j| j.name.clone()),
        }
    }
}

impl VaultData {
    pub fn view(&self) -> Vec<FolderView> {
        self.folders
            .iter()
            .map(|f| FolderView {
                id: f.id.clone(),
                name: f.name.clone(),
                connections: f.connections.iter().map(|c| ConnectionView::new(&self.resolved(c), self)).collect(),
            })
            .collect()
    }

    pub fn connection_count(&self) -> usize {
        self.folders.iter().map(|f| f.connections.len()).sum()
    }

    /// Retourne le dossier du nom donné, en le créant au besoin.
    pub fn folder_mut_by_name(&mut self, name: &str) -> &mut Folder {
        let name = if name.trim().is_empty() { "Importé" } else { name.trim() };
        if let Some(i) = self.folders.iter().position(|f| f.name.eq_ignore_ascii_case(name)) {
            return &mut self.folders[i];
        }
        self.folders.push(Folder { id: new_id(), name: name.to_string(), connections: vec![] });
        self.folders.last_mut().unwrap()
    }

    pub fn find(&self, id: &str) -> Option<&Connection> {
        self.folders.iter().flat_map(|f| f.connections.iter()).find(|c| c.id == id)
    }

    /// Copie de la connexion avec les identifiants partagés appliqués.
    pub fn resolved(&self, c: &Connection) -> Connection {
        let mut out = c.clone();
        if let Some(cred) = c.credential_id.as_ref().and_then(|id| self.credentials.iter().find(|k| &k.id == id)) {
            out.username = cred.username.clone();
            out.password = cred.password.clone();
            out.private_key = cred.private_key.clone();
        }
        out
    }

    pub fn credentials_view(&self) -> Vec<CredentialView> {
        self.credentials
            .iter()
            .map(|k| CredentialView {
                id: k.id.clone(),
                name: k.name.clone(),
                username: k.username.clone(),
                has_password: k.password.as_deref().is_some_and(|p| !p.is_empty()),
                has_private_key: k.private_key.as_deref().is_some_and(|p| !p.trim().is_empty()),
                used_by: self.folders.iter().flat_map(|f| &f.connections).filter(|c| c.credential_id.as_ref() == Some(&k.id)).count(),
            })
            .collect()
    }
}

/// Données envoyées par le formulaire de l'interface (pas de `Debug` : mot de passe en clair).
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    pub id: Option<String>,
    pub folder_id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    /// `None` : conserver le mot de passe existant. `Some("")` : l'effacer.
    pub password: Option<String>,
    /// Même logique que `password`.
    pub private_key: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub credential_id: Option<String>,
    /// `None` : conserver les redirections existantes.
    #[serde(default)]
    pub tunnels: Option<Vec<Tunnel>>,
    /// Bastion SSH (identifiant d'une autre connexion SSH du coffre).
    #[serde(default)]
    pub jump_id: Option<String>,
    /// Adresse MAC (Wake-on-LAN). Vide : aucune.
    #[serde(default)]
    pub mac: Option<String>,
    #[serde(default)]
    pub baud: Option<u32>,
}

pub fn host_key(host: &str, port: u16) -> String {
    format!("{}:{port}", host.to_ascii_lowercase())
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Un hôte valide n'est pas vide et ne contient ni espace ni caractère de contrôle
/// (il finit dans un fichier .rdp, une adresse ou des arguments).
pub fn valid_host(host: &str) -> bool {
    !host.is_empty() && !host.chars().any(|c| c.is_whitespace() || c.is_control())
}

pub fn non_empty(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_hides_secrets() {
        let k = Credential { id: "k".into(), name: "admin".into(), username: Some("root".into()), password: Some("S3cr3t!".into()), private_key: Some("CLE".into()) };
        let text = format!("{k:?}");
        assert!(text.contains("root") && !text.contains("S3cr3t!") && !text.contains("CLE"));
    }

    #[test]
    fn shared_credentials_are_applied() {
        let mut d = VaultData::default();
        d.credentials.push(Credential { id: "k".into(), name: "Admin domaine".into(), username: Some("CORP\\admin".into()), password: Some("pw".into()), private_key: None });
        d.folder_mut_by_name("Prod").connections.push(Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: "c".into(), name: "srv".into(), protocol: Protocol::Rdp, host: "h".into(), port: 3389,
            username: Some("local".into()), password: None, private_key: None, description: None, credential_id: Some("k".into()),
        });
        let r = d.resolved(d.find("c").unwrap());
        assert_eq!((r.username.as_deref(), r.password.as_deref()), (Some("CORP\\admin"), Some("pw")));
        let v = &d.view()[0].connections[0];
        assert!(v.has_password);
        assert_eq!(v.credential_name.as_deref(), Some("Admin domaine"));
        assert_eq!(d.credentials_view()[0].used_by, 1);
    }

    #[test]
    fn history_is_capped_and_keeps_latest() {
        let mut d = VaultData::default();
        let c = Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: "c".into(), name: "srv".into(), protocol: Protocol::Ssh, host: "h".into(), port: 22,
            username: None, password: Some("secret".into()), private_key: None, description: None, credential_id: None,
        };
        for i in 0..HISTORY_MAX + 5 {
            d.log(&c, LogEvent::Opened, Some(i.to_string()));
        }
        assert_eq!(d.history.len(), HISTORY_MAX);
        assert_eq!(d.history.last().unwrap().detail.as_deref(), Some((HISTORY_MAX + 4).to_string().as_str()));
        assert_eq!(d.history[0].detail.as_deref(), Some("5"));
    }
}
