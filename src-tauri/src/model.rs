//! Modèle de données : dossiers, connexions, protocoles.

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Rdp,
    Ssh,
    Vnc,
}

impl Protocol {
    pub fn default_port(self) -> u16 {
        match self {
            Protocol::Rdp => 3389,
            Protocol::Ssh => 22,
            Protocol::Vnc => 5900,
        }
    }

    /// Reconnaît aussi les noms utilisés par mRemoteNG (RDP, SSH2, VNC…).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "rdp" => Some(Protocol::Rdp),
            "ssh" | "ssh1" | "ssh2" => Some(Protocol::Ssh),
            "vnc" => Some(Protocol::Vnc),
            _ => None,
        }
    }
}

/// Connexion telle que stockée dans le coffre (mot de passe inclus).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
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
    #[serde(default)]
    pub description: Option<String>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(p) = self.password.as_mut() {
            p.zeroize();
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
pub struct VaultData {
    pub folders: Vec<Folder>,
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
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    pub id: String,
    pub name: String,
    pub connections: Vec<ConnectionView>,
}

impl From<&Connection> for ConnectionView {
    fn from(c: &Connection) -> Self {
        ConnectionView {
            id: c.id.clone(),
            name: c.name.clone(),
            protocol: c.protocol,
            host: c.host.clone(),
            port: c.port,
            username: c.username.clone(),
            description: c.description.clone(),
            has_password: c.password.as_deref().is_some_and(|p| !p.is_empty()),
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
                connections: f.connections.iter().map(Into::into).collect(),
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
}

/// Données envoyées par le formulaire de l'interface.
#[derive(Debug, Clone, Deserialize)]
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
    pub description: Option<String>,
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn non_empty(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}
