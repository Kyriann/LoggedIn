//! Import des fichiers .rdg de Remote Desktop Connection Manager (RDCMan).
//!
//! Le fichier est un XML : `<file>` contient des `<group>` (→ dossiers) et des
//! `<server>` (→ connexions RDP). Identifiants (`<logonCredentials>`) et port
//! (`<connectionSettings>`) s'héritent du parent, sauf s'ils sont redéfinis.
//! Les formats 2.2 (schemaVersion 1) et 2.7+ (schemaVersion 3) sont reconnus.
//!
//! Mots de passe : RDCMan les chiffre avec DPAPI (lié au compte Windows) ou avec
//! un certificat. Seul le cas DPAPI est déchiffré, sous Windows, et seulement si
//! le fichier a été enregistré par le même compte Windows : Windows fait le
//! déchiffrement lui-même, LoggedIn ne manipule aucune clé. Sinon le mot de passe
//! est laissé vide et compté dans le rapport.

use std::collections::HashMap;

use roxmltree::Node;

use crate::{
    model::{new_id, valid_host, Connection, Protocol, VaultData, FOLDER_MAX_DEPTH},
    transfer::ImportReport,
};

/// Au-delà, le fichier est suspect (un vrai fichier compte quelques centaines de groupes).
const MAX_GROUPS: usize = 5000;
const MAX_SERVERS: usize = 50_000;
/// Taille maximale d'une valeur (nom, hôte, commentaire, mot de passe chiffré).
const MAX_VALUE_LEN: usize = 4096;

#[derive(Clone, Default)]
struct Settings {
    username: Option<String>,
    domain: Option<String>,
    /// Mot de passe chiffré (base64), tel qu'il figure dans le fichier.
    password: Option<String>,
    port: Option<u16>,
}

struct Ctx<'a> {
    data: &'a mut VaultData,
    report: ImportReport,
    profiles: HashMap<String, Settings>,
    groups: usize,
    servers: usize,
}

fn child<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.children().find(|n| n.is_element() && n.tag_name().name() == name)
}

/// Texte d'un élément enfant, nettoyé ; `None` s'il est vide ou démesuré.
fn text(node: Node, name: &str) -> Option<String> {
    child(node, name)
        .and_then(|n| n.text())
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= MAX_VALUE_LEN)
        .map(str::to_string)
}

/// Propriété d'un groupe ou d'un serveur : sous `<properties>` (2.7+) ou directement (2.2).
fn prop(node: Node, name: &str) -> Option<String> {
    child(node, "properties").and_then(|p| text(p, name)).or_else(|| text(node, name))
}

fn inherits(node: Node) -> bool {
    node.attribute("inherit").is_some_and(|v| v.eq_ignore_ascii_case("FromParent"))
}

fn read_credentials(node: Node) -> Settings {
    Settings { username: text(node, "userName"), domain: text(node, "domain"), password: text(node, "password"), port: None }
}

/// Applique les réglages propres à `node` par-dessus ceux hérités.
fn apply(node: Node, inherited: &Settings, profiles: &HashMap<String, Settings>) -> Settings {
    let mut s = inherited.clone();
    if let Some(creds) = child(node, "logonCredentials").filter(|n| !inherits(*n)) {
        let profile = child(creds, "profileName");
        let scope = profile.and_then(|p| p.attribute("scope")).unwrap_or("Local");
        let name = profile.and_then(|p| p.text()).map(str::trim).unwrap_or("");
        let own = if scope.eq_ignore_ascii_case("File") {
            // Profil d'identifiants défini dans le fichier.
            profiles.get(&name.to_lowercase()).cloned().unwrap_or_default()
        } else if scope.eq_ignore_ascii_case("Global") {
            // Profil stocké dans les réglages de RDCMan sur le PC : absent du fichier.
            Settings::default()
        } else {
            read_credentials(creds)
        };
        s.username = own.username;
        s.domain = own.domain;
        s.password = own.password;
    }
    if let Some(cs) = child(node, "connectionSettings").filter(|n| !inherits(*n))
        && let Some(port) = text(cs, "port").and_then(|p| p.parse::<u16>().ok()).filter(|p| *p != 0)
    {
        s.port = Some(port);
    }
    s
}

pub fn import(data: &mut VaultData, xml: &str) -> Result<ImportReport, String> {
    // roxmltree ne charge jamais d'entité externe et borne l'expansion des entités internes.
    let doc = roxmltree::Document::parse(xml.trim_start_matches('\u{feff}')).map_err(|e| format!("XML invalide : {e}"))?;
    let root = doc.root_element();
    let file = (root.tag_name().name() == "RDCMan").then(|| child(root, "file")).flatten().ok_or("Ce fichier n'est pas un fichier RDCMan (.rdg).")?;

    let mut profiles = HashMap::new();
    for p in doc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "credentialsProfile").take(MAX_GROUPS) {
        if let Some(name) = child(p, "profileName").and_then(|n| n.text()).map(str::trim).filter(|n| !n.is_empty()) {
            profiles.insert(name.to_lowercase(), read_credentials(p));
        }
    }

    let settings = apply(file, &Settings::default(), &profiles);
    let name = prop(file, "name").unwrap_or_else(|| "Importé de RDCMan".into());
    let mut ctx = Ctx { data, report: ImportReport::default(), profiles, groups: 0, servers: 0 };
    walk(file, &mut vec![name], &settings, &mut ctx)?;
    Ok(ctx.report)
}

fn walk(node: Node, path: &mut Vec<String>, inherited: &Settings, ctx: &mut Ctx) -> Result<(), String> {
    for el in node.children().filter(Node::is_element) {
        match el.tag_name().name() {
            "group" => {
                ctx.groups += 1;
                if ctx.groups > MAX_GROUPS {
                    return Err(format!("Fichier refusé : plus de {MAX_GROUPS} groupes."));
                }
                if path.len() >= FOLDER_MAX_DEPTH {
                    // Trop profond : ignoré plutôt que d'aplatir l'arborescence.
                    ctx.report.skipped += el.descendants().filter(|n| n.is_element() && n.tag_name().name() == "server").count();
                    continue;
                }
                let settings = apply(el, inherited, &ctx.profiles);
                path.push(prop(el, "name").unwrap_or_else(|| "Sans nom".into()));
                walk(el, path, &settings, ctx)?;
                path.pop();
            }
            "server" => {
                ctx.servers += 1;
                if ctx.servers > MAX_SERVERS {
                    return Err(format!("Fichier refusé : plus de {MAX_SERVERS} serveurs."));
                }
                add_server(el, path, inherited, ctx);
            }
            // Les groupes intelligents (smartGroup) ne sont que des filtres : rien à importer.
            _ => {}
        }
    }
    Ok(())
}

fn add_server(el: Node, path: &[String], inherited: &Settings, ctx: &mut Ctx) {
    let Some(host) = prop(el, "name").filter(|h| valid_host(h)) else {
        ctx.report.skipped += 1;
        return;
    };
    let s = apply(el, inherited, &ctx.profiles);
    let username = match (s.domain, s.username) {
        (Some(d), Some(u)) if !u.contains('\\') && !u.contains('@') => Some(format!("{d}\\{u}")),
        (_, u) => u,
    };
    let password = s.password.and_then(|p| {
        let plain = decrypt_password(&p);
        if plain.is_none() {
            ctx.report.passwords_skipped += 1;
        }
        plain
    });
    let conn = Connection {
        favorite: false,
        tunnels: Vec::new(),
        jump_id: None,
        mac: None,
        baud: None,
        id: new_id(),
        name: prop(el, "displayName").unwrap_or_else(|| host.clone()),
        protocol: Protocol::Rdp,
        port: s.port.unwrap_or(Protocol::Rdp.default_port()),
        host,
        username,
        password,
        private_key: None,
        description: prop(el, "comment"),
        credential_id: None,
    };
    ctx.data.folder_mut_by_path(path).connections.push(conn);
    ctx.report.imported += 1;
}

/// Déchiffre un mot de passe RDCMan protégé par DPAPI (compte Windows courant).
#[cfg(windows)]
fn decrypt_password(value: &str) -> Option<String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine};
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
    };

    let mut raw = B64.decode(value.trim()).ok()?;
    let input = CRYPT_INTEGER_BLOB { cbData: u32::try_from(raw.len()).ok()?, pbData: raw.as_mut_ptr() };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY : `input` pointe sur `raw`, vivant pendant l'appel ; `out` est alloué par
    // Windows (LocalAlloc) puis copié et libéré ci-dessous.
    unsafe { CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
    unsafe { LocalFree(Some(HLOCAL(out.pbData.cast()))) };
    utf16_password(&bytes)
}

/// Hors Windows, DPAPI n'existe pas : le mot de passe est à ressaisir.
#[cfg(not(windows))]
fn decrypt_password(_value: &str) -> Option<String> {
    None
}

/// RDCMan chiffre la chaîne en UTF-16 LE.
#[cfg_attr(not(windows), allow(dead_code))]
fn utf16_password(bytes: &[u8]) -> Option<String> {
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let s = String::from_utf16(&units).ok()?;
    let s = s.trim_end_matches('\0');
    (!s.is_empty()).then(|| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Fichier fictif au format RDCMan 2.7+ (schemaVersion 3).
    const SAMPLE_V3: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<RDCMan programVersion="2.90" schemaVersion="3">
  <file>
    <credentialsProfiles>
      <credentialsProfile inherit="None">
        <profileName scope="Local">Admins</profileName>
        <userName>adm-test</userName>
        <password>AQAAANCMnd8BFdERjHoAwE/Cl+s=</password>
        <domain>EXEMPLE</domain>
      </credentialsProfile>
    </credentialsProfiles>
    <properties><expanded>True</expanded><name>Labo</name></properties>
    <logonCredentials inherit="None">
      <profileName scope="Local">Custom</profileName>
      <userName>utilisateur</userName>
      <password />
      <domain>EXEMPLE</domain>
    </logonCredentials>
    <connectionSettings inherit="None"><port>3390</port></connectionSettings>
    <server><properties><displayName>Racine</displayName><name>srv-racine.example.test</name></properties></server>
    <group>
      <properties><expanded>True</expanded><name>Production</name></properties>
      <server>
        <properties><displayName>SRV-WEB</displayName><name>192.0.2.10</name><comment>Serveur web</comment></properties>
        <logonCredentials inherit="None"><profileName scope="File">Admins</profileName></logonCredentials>
        <connectionSettings inherit="None"><port>3389</port></connectionSettings>
      </server>
      <group>
        <properties><name>Bases</name></properties>
        <server><properties><name>srv-db.example.test</name></properties></server>
        <server><properties><name>hote invalide</name></properties></server>
      </group>
    </group>
    <smartGroup><properties><name>Filtre</name></properties></smartGroup>
  </file>
  <connected /><favorites /><recentlyUsed />
</RDCMan>"#;

    #[test]
    fn imports_groups_servers_and_inheritance() {
        let mut d = VaultData::default();
        let r = import(&mut d, SAMPLE_V3).unwrap();
        assert_eq!((r.imported, r.skipped), (3, 1));
        // Le mot de passe du profil (chiffré DPAPI, factice) n'est pas récupérable ici.
        #[cfg(not(windows))]
        assert_eq!(r.passwords_skipped, 1);

        let labo = d.folders.iter().find(|f| f.name == "Labo").unwrap();
        let racine = &labo.connections[0];
        assert_eq!((racine.name.as_str(), racine.port, racine.protocol), ("Racine", 3390, Protocol::Rdp));
        assert_eq!(racine.username.as_deref(), Some("EXEMPLE\\utilisateur"));
        assert_eq!(racine.password, None);

        let prod = d.folders.iter().find(|f| f.name == "Production").unwrap();
        assert_eq!(prod.parent_id.as_deref(), Some(labo.id.as_str()));
        let web = &prod.connections[0];
        assert_eq!((web.host.as_str(), web.port), ("192.0.2.10", 3389));
        assert_eq!(web.username.as_deref(), Some("EXEMPLE\\adm-test"));
        assert_eq!(web.description.as_deref(), Some("Serveur web"));

        let bases = d.folders.iter().find(|f| f.name == "Bases").unwrap();
        assert_eq!(bases.parent_id.as_deref(), Some(prod.id.as_str()));
        // Hérite du port et des identifiants du fichier ; nom affiché = hôte.
        let db = &bases.connections[0];
        assert_eq!((db.name.as_str(), db.port), ("srv-db.example.test", 3390));
        assert_eq!(db.username.as_deref(), Some("EXEMPLE\\utilisateur"));
        assert!(!d.folders.iter().any(|f| f.name == "Filtre"));
    }

    #[test]
    fn imports_old_format() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<RDCMan schemaVersion="1"><version>2.2</version>
  <file><properties><name>Ancien</name></properties>
    <group><properties><name>Sites</name></properties>
      <server><name>srv1.example.test</name><displayName>Site 1</displayName><comment />
        <logonCredentials inherit="FromParent" /><connectionSettings inherit="FromParent" />
      </server>
    </group>
  </file>
</RDCMan>"#;
        let mut d = VaultData::default();
        assert_eq!(import(&mut d, xml).unwrap().imported, 1);
        let c = &d.folders.iter().find(|f| f.name == "Sites").unwrap().connections[0];
        assert_eq!((c.name.as_str(), c.host.as_str(), c.port, c.username.as_deref()), ("Site 1", "srv1.example.test", 3389, None));
    }

    #[test]
    fn refuses_other_files() {
        let mut d = VaultData::default();
        assert!(import(&mut d, "pas du xml").is_err());
        assert!(import(&mut d, "<Connections><Node /></Connections>").is_err());
        assert_eq!(d.connection_count(), 0);
    }

    #[test]
    fn refuses_external_entities_and_too_many_groups() {
        let xxe = r#"<?xml version="1.0"?><!DOCTYPE RDCMan [<!ENTITY x SYSTEM "file:///etc/passwd">]>
<RDCMan><file><server><properties><name>&x;</name></properties></server></file></RDCMan>"#;
        let mut d = VaultData::default();
        assert!(import(&mut d, xxe).is_err(), "entité externe refusée");

        let groups = "<group><properties><name>g</name></properties></group>".repeat(MAX_GROUPS + 1);
        let xml = format!("<RDCMan><file>{groups}</file></RDCMan>");
        assert!(import(&mut d, &xml).unwrap_err().contains("groupes"));
    }

    #[test]
    fn too_deep_groups_are_skipped() {
        let depth = FOLDER_MAX_DEPTH + 3;
        let xml = format!(
            "<RDCMan><file><properties><name>F</name></properties>{}<server><properties><name>srv.example.test</name></properties></server>{}</file></RDCMan>",
            "<group><properties><name>g</name></properties>".repeat(depth),
            "</group>".repeat(depth)
        );
        let mut d = VaultData::default();
        let r = import(&mut d, &xml).unwrap();
        assert_eq!((r.imported, r.skipped), (0, 1));
        assert!(d.folders.len() <= FOLDER_MAX_DEPTH);
    }

    #[test]
    fn utf16_decoding() {
        let bytes: Vec<u8> = "Mot2passe\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(utf16_password(&bytes).as_deref(), Some("Mot2passe"));
        assert_eq!(utf16_password(&[1, 2, 3]), None);
    }
}
