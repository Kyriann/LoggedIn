//! Consoles web (iLO, iDRAC, IPMI…) : une vue web native posée sur l'onglet.
//!
//! La page distante n'a accès à aucune commande de LoggedIn : les droits IPC
//! ne s'appliquent qu'aux pages locales de l'application.

use crate::model::Connection;

/// Adresse à ouvrir : l'hôte s'il contient déjà http(s)://, sinon
/// `https://hôte:port` (http pour le port 80).
pub fn url_of(c: &Connection) -> Result<tauri::Url, String> {
    let host = c.host.trim();
    let raw = if host.starts_with("http://") || host.starts_with("https://") {
        host.to_string()
    } else if host.contains(':') || host.contains('/') {
        return Err("Seules les adresses http:// et https:// sont acceptées.".into());
    } else {
        let scheme = if c.port == 80 { "http" } else { "https" };
        match c.port {
            443 | 80 => format!("{scheme}://{host}/"),
            p => format!("{scheme}://{host}:{p}/"),
        }
    };
    let url = tauri::Url::parse(&raw).map_err(|e| format!("Adresse web invalide : {e}"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Seules les adresses http:// et https:// sont acceptées.".into());
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Protocol;

    fn conn(host: &str, port: u16) -> Connection {
        Connection {
            id: "x".into(), name: "x".into(), protocol: Protocol::Web, host: host.into(), port,
            username: None, password: None, private_key: None, description: None, credential_id: None,
            favorite: false, tunnels: Vec::new(), jump_id: None, mac: None, baud: None,
        }
    }

    #[test]
    fn urls() {
        assert_eq!(url_of(&conn("10.0.0.5", 443)).unwrap().as_str(), "https://10.0.0.5/");
        assert_eq!(url_of(&conn("ilo01", 8443)).unwrap().as_str(), "https://ilo01:8443/");
        assert_eq!(url_of(&conn("printer", 80)).unwrap().as_str(), "http://printer/");
        assert_eq!(url_of(&conn("https://idrac.corp/login.html", 443)).unwrap().as_str(), "https://idrac.corp/login.html");
        assert!(url_of(&conn("javascript:alert(1)", 443)).is_err());
        assert!(url_of(&conn("file:///C:/Windows", 443)).is_err());
    }
}
