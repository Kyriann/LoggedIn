//! Modèle de données des connexions (dossiers, protocoles, hôtes).
//! Les identifiants ne sont jamais stockés ici : ils iront dans le coffre chiffré.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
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
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub connections: Vec<Connection>,
}

fn conn(id: &str, name: &str, protocol: Protocol, host: &str, user: Option<&str>, desc: &str) -> Connection {
    Connection {
        id: id.into(),
        name: name.into(),
        protocol,
        host: host.into(),
        port: protocol.default_port(),
        username: user.map(Into::into),
        description: Some(desc.into()),
    }
}

/// Données de démonstration, en attendant la persistance chiffrée.
pub fn demo_tree() -> Vec<Folder> {
    use Protocol::*;
    vec![
        Folder {
            id: "prod".into(),
            name: "Production".into(),
            connections: vec![
                conn("srv-ad01", "SRV-AD01", Rdp, "10.0.0.10", Some("CORP\\admin"), "Contrôleur de domaine"),
                conn("web-prod-01", "web-prod-01", Ssh, "10.0.1.21", Some("admin"), "Serveur web Nginx"),
                conn("db-prod-01", "db-prod-01", Ssh, "10.0.1.30", Some("admin"), "PostgreSQL 17"),
            ],
        },
        Folder {
            id: "rec".into(),
            name: "Recette".into(),
            connections: vec![
                conn("srv-app-rec", "SRV-APP-REC", Rdp, "10.10.0.15", Some("REC\\admin"), "Serveur applicatif"),
                conn("kiosk", "kiosk-accueil", Vnc, "10.10.2.40", None, "Borne d'accueil"),
            ],
        },
    ]
}

#[tauri::command]
pub fn list_connections() -> Vec<Folder> {
    demo_tree()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_ports() {
        assert_eq!(Protocol::Rdp.default_port(), 3389);
        assert_eq!(Protocol::Ssh.default_port(), 22);
        assert_eq!(Protocol::Vnc.default_port(), 5900);
    }

    #[test]
    fn serializes_camel_case_lowercase_protocol() {
        let json = serde_json::to_value(&demo_tree()[0].connections[1]).unwrap();
        assert_eq!(json["protocol"], "ssh");
        assert_eq!(json["port"], 22);
    }
}
