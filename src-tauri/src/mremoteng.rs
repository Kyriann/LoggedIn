//! Import du fichier de connexions natif de mRemoteNG (confCons.xml).
//!
//! mRemoteNG chiffre les mots de passe en AES-256-GCM avec une clé PBKDF2-SHA1
//! dérivée de son mot de passe maître (« mR3m » par défaut). Format de chaque
//! valeur chiffrée, en base64 : sel (16) | nonce (16) | texte chiffré | tag (16),
//! le sel servant aussi de données associées.

use aes_gcm::{
    aead::{consts::U16, Aead, KeyInit, Payload},
    aes::Aes256,
    AesGcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use sha1::Sha1;

use crate::{
    model::{new_id, valid_host, Connection, Protocol, VaultData},
    transfer::ImportReport,
};

type MrngCipher = AesGcm<Aes256, U16>;
pub const DEFAULT_PASSWORD: &str = "mR3m";
const MAX_KDF_ITERATIONS: u32 = 1_000_000;

fn derive(password: &str, salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha1>(password.as_bytes(), salt, iterations, &mut key);
    key
}

pub fn decrypt(value: &str, password: &str, iterations: u32) -> Option<String> {
    let raw = B64.decode(value.trim()).ok()?;
    if raw.len() < 16 + 16 + 16 {
        return None;
    }
    let (salt, rest) = raw.split_at(16);
    let (nonce, ct) = rest.split_at(16);
    let key = derive(password, salt, iterations);
    let cipher = MrngCipher::new_from_slice(&key).ok()?;
    let plain = cipher.decrypt(Nonce::<U16>::from_slice(nonce), Payload { msg: ct, aad: salt }).ok()?;
    String::from_utf8(plain).ok()
}

#[cfg(test)]
pub fn encrypt(plain: &str, password: &str, iterations: u32) -> String {
    let salt = [7u8; 16];
    let nonce = [9u8; 16];
    let key = derive(password, &salt, iterations);
    let cipher = MrngCipher::new_from_slice(&key).unwrap();
    let ct = cipher.encrypt(Nonce::<U16>::from_slice(&nonce), Payload { msg: plain.as_bytes(), aad: &salt }).unwrap();
    B64.encode([salt.as_slice(), &nonce, &ct].concat())
}

pub fn import(data: &mut VaultData, xml: &str, password: Option<&str>) -> Result<ImportReport, String> {
    let password = password.filter(|p| !p.is_empty()).unwrap_or(DEFAULT_PASSWORD);
    let mut xml = xml.trim_start_matches('\u{feff}').to_string();
    let mut doc = roxmltree::Document::parse(&xml).map_err(|e| format!("XML invalide : {e}"))?;
    let root = doc.root_element();
    let iterations: u32 = root.attribute("KdfIterations").and_then(|v| v.parse().ok()).unwrap_or(1000);
    // mRemoteNG propose 1 000 à 50 000 itérations : au-delà, un fichier piégé
    // bloquerait LoggedIn pendant des heures (calcul refait pour chaque mot de passe).
    if !(1..=MAX_KDF_ITERATIONS).contains(&iterations) {
        return Err(format!("Fichier mRemoteNG invalide : {iterations} itérations (maximum {MAX_KDF_ITERATIONS})."));
    }

    // Vérifie le mot de passe grâce à l'attribut « Protected ».
    if let Some(protected) = root.attribute("Protected")
        && decrypt(protected, password, iterations).is_none()
    {
        return Err("Ce fichier mRemoteNG est protégé par un mot de passe personnalisé : saisissez-le pour l'importer.".into());
    }

    // Fichier entièrement chiffré : le contenu du nœud racine est lui-même chiffré.
    if root.attribute("FullFileEncryption").is_some_and(|v| v.eq_ignore_ascii_case("true")) {
        let inner = decrypt(root.text().unwrap_or_default(), password, iterations).ok_or("Impossible de déchiffrer le fichier mRemoteNG.")?;
        let tag = root.tag_name().name();
        let attrs: String = root.attributes().map(|a| format!(" {}=\"{}\"", a.name(), escape_attr(a.value()))).collect();
        xml = format!("<{tag}{attrs}>{inner}</{tag}>");
        doc = roxmltree::Document::parse(&xml).map_err(|e| format!("XML invalide : {e}"))?;
    }

    let mut report = ImportReport::default();
    walk(doc.root_element(), &mut vec![], data, password, iterations, &mut report);
    Ok(report)
}

/// Échappe une valeur d'attribut XML (les valeurs lues sont déjà décodées).
fn escape_attr(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;")
}

fn walk(node: roxmltree::Node, path: &mut Vec<String>, data: &mut VaultData, pw: &str, iter: u32, report: &mut ImportReport) {
    for child in node.children().filter(|n| n.is_element() && n.tag_name().name() == "Node") {
        let attr = |k: &str| child.attribute(k).map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
        let name = attr("Name").unwrap_or_else(|| "Sans nom".into());
        if child.attribute("Type") == Some("Container") {
            path.push(name);
            walk(child, path, data, pw, iter, report);
            path.pop();
            continue;
        }
        let (Some(host), Some(protocol)) = (attr("Hostname").filter(|h| valid_host(h)), attr("Protocol").and_then(|p| Protocol::parse(&p))) else {
            report.skipped += 1;
            continue;
        };
        let username = match (attr("Domain"), attr("Username")) {
            (Some(d), Some(u)) if protocol == Protocol::Rdp && !u.contains('\\') => Some(format!("{d}\\{u}")),
            (_, u) => u,
        };
        let conn = Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: attr("MacAddress").and_then(|m| crate::wol::normalize_mac(&m).ok().flatten()),
            baud: None,
            id: new_id(),
            name,
            protocol,
            port: attr("Port").and_then(|p| p.parse().ok()).filter(|p| *p != 0).unwrap_or(protocol.default_port()),
            host,
            username,
            password: attr("Password").and_then(|p| decrypt(&p, pw, iter)).filter(|p| !p.is_empty()),
            private_key: None,
            description: attr("Descr"),
            credential_id: None,
        };
        let root = ["Importé de mRemoteNG".to_string()];
        // Les dossiers imbriqués de mRemoteNG deviennent des sous-dossiers.
        data.folder_mut_by_path(if path.is_empty() { &root } else { &path[..] }).connections.push(conn);
        report.imported += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(password: &str) -> String {
        let pw = encrypt("S3cret!", password, 1000);
        let protected = encrypt(if password == DEFAULT_PASSWORD { "ThisIsNotProtected" } else { "ThisIsProtected" }, password, 1000);
        format!(
            r#"<?xml version="1.0" encoding="utf-8"?>
<mrng:Connections xmlns:mrng="http://mremoteng.org" Name="Connections" Export="false" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000" FullFileEncryption="false" Protected="{protected}" ConfVersion="2.6">
  <Node Name="Production" Type="Container" Expanded="true">
    <Node Name="SRV-AD01" Type="Connection" Descr="DC" Username="admin" Domain="CORP" Password="{pw}" Hostname="10.0.0.10" Protocol="RDP" Port="3389" />
    <Node Name="Linux" Type="Container">
      <Node Name="web" Type="Connection" Username="root" Password="" Hostname="10.0.1.21" Protocol="SSH2" Port="22" />
    </Node>
  </Node>
  <Node Name="telnet" Type="Connection" Hostname="1.2.3.4" Protocol="Telnet" Port="23" />
  <Node Name="rlogin" Type="Connection" Hostname="1.2.3.5" Protocol="Rlogin" Port="513" />
</mrng:Connections>"#
        )
    }

    #[test]
    fn decrypt_roundtrip() {
        assert_eq!(decrypt(&encrypt("abc", "mR3m", 1000), "mR3m", 1000).as_deref(), Some("abc"));
        assert_eq!(decrypt(&encrypt("abc", "mR3m", 1000), "autre", 1000), None);
    }

    #[test]
    fn imports_tree_and_passwords() {
        let mut d = VaultData::default();
        let r = import(&mut d, &sample(DEFAULT_PASSWORD), None).unwrap();
        assert_eq!(r, ImportReport { imported: 3, skipped: 1, ..Default::default() });
        assert!(d.folders.iter().flat_map(|f| &f.connections).any(|c| c.protocol == Protocol::Telnet && c.port == 23));
        let prod = d.folders.iter().find(|f| f.name == "Production").unwrap();
        assert_eq!(prod.connections[0].username.as_deref(), Some("CORP\\admin"));
        assert_eq!(prod.connections[0].password.as_deref(), Some("S3cret!"));
        let linux = d.folders.iter().find(|f| f.name == "Linux").unwrap();
        assert_eq!(linux.parent_id.as_deref(), Some(prod.id.as_str()), "sous-dossier de Production");
        assert_eq!(linux.connections[0].protocol, Protocol::Ssh);
    }

    #[test]
    fn refuses_absurd_kdf_iterations() {
        let xml = sample(DEFAULT_PASSWORD).replace(r#"KdfIterations="1000""#, r#"KdfIterations="4000000000""#);
        assert!(import(&mut VaultData::default(), &xml, None).is_err());
    }

    #[test]
    fn custom_password_required() {
        let mut d = VaultData::default();
        assert!(import(&mut d, &sample("monmdp"), None).is_err());
        assert_eq!(import(&mut d, &sample("monmdp"), Some("monmdp")).unwrap().imported, 3);
    }

    #[test]
    fn full_file_encryption() {
        let inner = r#"<Node Name="Prod &amp; Recette" Type="Container"><Node Name="srv" Type="Connection" Hostname="10.0.0.9" Protocol="SSH2" Port="0" Username="u" Domain="D" /></Node>"#;
        let xml = format!(
            r#"<?xml version="1.0" encoding="utf-8"?><mrng:Connections xmlns:mrng="http://mremoteng.org" Name="R&amp;D &quot;labo&quot;" KdfIterations="1000" FullFileEncryption="true" Protected="{}" ConfVersion="2.6">{}</mrng:Connections>"#,
            encrypt("ThisIsNotProtected", DEFAULT_PASSWORD, 1000),
            encrypt(inner, DEFAULT_PASSWORD, 1000)
        );
        let mut d = VaultData::default();
        let r = import(&mut d, &xml, None).unwrap();
        assert_eq!(r.imported, 1);
        let c = &d.folders[0].connections[0];
        assert_eq!(d.folders[0].name, "Prod & Recette");
        // SSH : le domaine n'est pas ajouté ; port 0 : port par défaut.
        assert_eq!((c.port, c.username.as_deref()), (22, Some("u")));
    }

    #[test]
    fn invalid_files_are_refused() {
        let mut d = VaultData::default();
        assert!(import(&mut d, "pas du xml", None).is_err());
        assert!(decrypt("trop-court", DEFAULT_PASSWORD, 1000).is_none());
        assert_eq!(d.connection_count(), 0);
    }
}
