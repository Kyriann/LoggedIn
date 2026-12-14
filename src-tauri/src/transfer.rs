//! Import / export du coffre en JSON et CSV.
//! L'import CSV reconnaît aussi les exports CSV de mRemoteNG ; voir aussi
//! `mremoteng` (confCons.xml) et `rdcman` (.rdg).

use serde::{Deserialize, Serialize};

use std::collections::HashMap;

use crate::model::{new_id, non_empty, valid_host, Connection, Credential, Folder, Protocol, VaultData};

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Json,
    Csv,
    /// confCons.xml de mRemoteNG (import uniquement).
    Xml,
    /// Fichier .rdg de Remote Desktop Connection Manager (import uniquement).
    Rdg,
}

impl Format {
    pub fn from_path(path: &str) -> Option<Self> {
        let lower = path.to_ascii_lowercase();
        if lower.ends_with(".json") {
            Some(Format::Json)
        } else if lower.ends_with(".csv") {
            Some(Format::Csv)
        } else if lower.ends_with(".xml") {
            Some(Format::Xml)
        } else if lower.ends_with(".rdg") {
            Some(Format::Rdg)
        } else {
            None
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsonExport {
    format: String,
    version: u32,
    includes_passwords: bool,
    folders: Vec<Folder>,
    #[serde(default)]
    credentials: Vec<Credential>,
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: usize,
    pub skipped: usize,
    /// Mots de passe présents dans le fichier mais impossibles à récupérer (chiffrés).
    pub passwords_skipped: usize,
}

/// Copie des dossiers sans aucun secret : ni mot de passe, ni clé privée SSH.
fn without_passwords(data: &VaultData) -> Vec<Folder> {
    let mut folders = data.folders.clone();
    for c in folders.iter_mut().flat_map(|f| f.connections.iter_mut()) {
        c.password = None;
        // Une clé privée SSH est un secret au même titre qu'un mot de passe.
        c.private_key = None;
    }
    folders
}

pub fn export(data: &VaultData, format: Format, include_passwords: bool) -> Result<String, String> {
    if matches!(format, Format::Xml | Format::Rdg) {
        return Err("L'export se fait en JSON ou en CSV.".into());
    }
    let folders = if include_passwords { data.folders.clone() } else { without_passwords(data) };
    let mut credentials = data.credentials.clone();
    if !include_passwords {
        for k in &mut credentials {
            k.password = None;
            k.private_key = None;
        }
    }
    match format {
        Format::Json => serde_json::to_string_pretty(&JsonExport {
            format: "loggedin-export".into(),
            version: 1,
            includes_passwords: include_passwords,
            folders,
            credentials,
        })
        .map_err(|e| e.to_string()),
        Format::Xml | Format::Rdg => unreachable!(),
        Format::Csv => {
            let mut w = csv::WriterBuilder::new().delimiter(b';').from_writer(vec![]);
            w.write_record(["Folder", "Name", "Protocol", "Hostname", "Port", "Username", "Password", "Description"])
                .map_err(|e| e.to_string())?;
            let resolver = VaultData { folders: vec![], known_hosts: Default::default(), credentials, ..Default::default() };
            for f in &folders {
                let path = data.folder_path(&f.id);
                for c in &f.connections {
                    let c = &resolver.resolved(c);
                    w.write_record([
                        path.as_str(),
                        &c.name,
                        &format!("{:?}", c.protocol).to_uppercase(),
                        &c.host,
                        &c.port.to_string(),
                        c.username.as_deref().unwrap_or(""),
                        c.password.as_deref().unwrap_or(""),
                        c.description.as_deref().unwrap_or(""),
                    ])
                    .map_err(|e| e.to_string())?;
                }
            }
            let bytes = w.into_inner().map_err(|e| e.to_string())?;
            String::from_utf8(bytes).map_err(|e| e.to_string())
        }
    }
}

/// Ajoute au coffre les connexions du contenu importé (fusion par nom de dossier).
pub fn import(data: &mut VaultData, format: Format, content: &str, source_password: Option<&str>) -> Result<ImportReport, String> {
    let content = content.trim_start_matches('\u{feff}');
    match format {
        Format::Json => import_json(data, content),
        Format::Csv => import_csv(data, content),
        Format::Xml => crate::mremoteng::import(data, content, source_password),
        Format::Rdg => crate::rdcman::import(data, content),
    }
}

fn import_json(data: &mut VaultData, content: &str) -> Result<ImportReport, String> {
    #[derive(Deserialize)]
    struct Any {
        folders: Vec<Folder>,
        #[serde(default)]
        credentials: Vec<Credential>,
    }
    let parsed: Any = serde_json::from_str(content).map_err(|e| format!("JSON invalide : {e}"))?;
    // Un vrai coffre compte quelques centaines de dossiers : au-delà, le fichier est suspect.
    if parsed.folders.len() > 5000 {
        return Err("Fichier refusé : plus de 5000 dossiers.".into());
    }
    let mut report = ImportReport::default();
    // Les identifiants partagés reçoivent de nouveaux identifiants internes.
    let mut remap = HashMap::new();
    for k in &parsed.credentials {
        let mut k = k.clone();
        let id = new_id();
        remap.insert(k.id.clone(), id.clone());
        k.id = id;
        data.credentials.push(k);
    }
    // Nouveaux identifiants pour les connexions, pour garder les liens vers les bastions.
    let ids: HashMap<String, String> = parsed
        .folders
        .iter()
        .flat_map(|f| f.connections.iter())
        .map(|c| (c.id.clone(), new_id()))
        .collect();
    // Chemin de chaque dossier du fichier, pour recréer les sous-dossiers.
    let source = VaultData { folders: parsed.folders.clone(), ..Default::default() };
    let paths: HashMap<String, Vec<String>> = parsed
        .folders
        .iter()
        .map(|f| {
            let mut names = Vec::new();
            let mut cur = Some(f.clone());
            while let Some(x) = cur {
                names.push(x.name.clone());
                cur = source.checked_parent(&x).and_then(|p| source.folders.iter().find(|y| y.id == p).cloned());
            }
            names.reverse();
            (f.id.clone(), names)
        })
        .collect();
    for f in parsed.folders {
        let target = data.folder_mut_by_path(&paths[&f.id]);
        for c in &f.connections {
            // Même contrôle que la fiche : un fichier piégé ne doit pas glisser
            // un hôte avec espaces ou sauts de ligne.
            if !valid_host(c.host.trim()) {
                report.skipped += 1;
                continue;
            }
            let mut c = c.clone();
            c.host = c.host.trim().to_string();
            c.id = ids.get(&c.id).cloned().unwrap_or_else(new_id);
            c.credential_id = c.credential_id.take().and_then(|id| remap.get(&id).cloned());
            c.jump_id = c.jump_id.take().and_then(|id| ids.get(&id).cloned());
            target.connections.push(c);
            report.imported += 1;
        }
    }
    Ok(report)
}

fn import_csv(data: &mut VaultData, content: &str) -> Result<ImportReport, String> {
    let first = content.lines().next().unwrap_or_default();
    let delimiter = if first.matches(';').count() >= first.matches(',').count() { b';' } else { b',' };
    let mut r = csv::ReaderBuilder::new().delimiter(delimiter).flexible(true).from_reader(content.as_bytes());
    let headers: Vec<String> = r.headers().map_err(|e| e.to_string())?.iter().map(|h| h.trim().to_ascii_lowercase()).collect();
    let col = |names: &[&str]| names.iter().find_map(|n| headers.iter().position(|h| h == n));
    let c_name = col(&["name", "nom"]);
    let c_folder = col(&["folder", "dossier", "panel"]);
    let c_proto = col(&["protocol", "protocole"]);
    let c_host = col(&["hostname", "host", "hôte", "hote", "address"]).ok_or("Colonne « Hostname » introuvable dans le CSV.")?;
    let c_port = col(&["port"]);
    let c_user = col(&["username", "user", "utilisateur"]);
    let c_domain = col(&["domain", "domaine"]);
    let c_pass = col(&["password", "mot de passe"]);
    let c_desc = col(&["description"]);

    let mut report = ImportReport::default();
    for rec in r.records() {
        let rec = rec.map_err(|e| e.to_string())?;
        let get = |i: Option<usize>| non_empty(i.and_then(|i| rec.get(i)).map(str::to_string));
        let (Some(host), Some(protocol)) = (get(Some(c_host)).filter(|h| valid_host(h)), get(c_proto).and_then(|p| Protocol::parse(&p))) else {
            report.skipped += 1;
            continue;
        };
        let username = match (get(c_domain), get(c_user)) {
            (Some(d), Some(u)) if protocol == Protocol::Rdp && !u.contains('\\') => Some(format!("{d}\\{u}")),
            (_, u) => u,
        };
        let conn = Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: new_id(),
            name: get(c_name).unwrap_or_else(|| host.clone()),
            protocol,
            port: get(c_port).and_then(|p| p.parse().ok()).filter(|p| *p != 0).unwrap_or(protocol.default_port()),
            host,
            username,
            password: get(c_pass),
            private_key: None,
            description: get(c_desc),
            credential_id: None,
        };
        data.folder_mut_by_name(&get(c_folder).unwrap_or_default()).connections.push(conn);
        report.imported += 1;
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> VaultData {
        let mut d = VaultData::default();
        d.folder_mut_by_name("Prod").connections.push(Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: "1".into(),
            name: "web".into(),
            protocol: Protocol::Ssh,
            host: "10.0.0.2".into(),
            port: 2222,
            username: Some("admin".into()),
            password: Some("pw;\"x".into()),
            private_key: None,
            description: Some("Nginx".into()),
            credential_id: None,
        });
        d
    }

    #[test]
    fn json_roundtrip_with_and_without_passwords() {
        let src = sample();
        let mut dst = VaultData::default();
        let r = import(&mut dst, Format::Json, &export(&src, Format::Json, true).unwrap(), None).unwrap();
        assert_eq!(r, ImportReport { imported: 1, skipped: 0, ..Default::default() });
        assert_eq!(dst.folders[0].connections[0].password.as_deref(), Some("pw;\"x"));

        let without = export(&src, Format::Json, false).unwrap();
        assert!(!without.contains("pw;"));
    }

    #[test]
    fn export_without_passwords_drops_private_keys() {
        let mut src = sample();
        src.folders[0].connections[0].private_key = Some("-----BEGIN OPENSSH PRIVATE KEY-----secret".into());
        let without = export(&src, Format::Json, false).unwrap();
        assert!(!without.contains("PRIVATE KEY"), "la clé privée ne doit pas sortir sans les mots de passe");
        let with = export(&src, Format::Json, true).unwrap();
        assert!(with.contains("PRIVATE KEY"));
    }

    #[test]
    fn json_import_checks_hosts_and_keeps_jump_hosts() {
        let json = r#"{"folders":[{"id":"f","name":"Prod","connections":[
            {"id":"b","name":"bastion","protocol":"ssh","host":"10.0.0.1","port":22},
            {"id":"c","name":"cible","protocol":"ssh","host":"10.0.0.2","port":22,"jumpId":"b"},
            {"id":"x","name":"piège","protocol":"rdp","host":"10.0.0.3\r\ndrivestoredirect:s:*","port":3389}
        ]}]}"#;
        let mut d = VaultData::default();
        let r = import(&mut d, Format::Json, json, None).unwrap();
        assert_eq!(r, ImportReport { imported: 2, skipped: 1, ..Default::default() });
        let list = &d.folders[0].connections;
        assert_eq!(list[1].jump_id.as_deref(), Some(list[0].id.as_str()));
        assert_ne!(list[0].id, "b");
    }

    #[test]
    fn csv_import_skips_bad_hosts() {
        let mut d = VaultData::default();
        let r = import(&mut d, Format::Csv, "name;host;protocol\nok;1.2.3.4;ssh\nko;\"1.2.3.4 /admin\";rdp\n", None).unwrap();
        assert_eq!(r, ImportReport { imported: 1, skipped: 1, ..Default::default() });
    }

    #[test]
    fn csv_roundtrip() {
        let src = sample();
        let mut dst = VaultData::default();
        import(&mut dst, Format::Csv, &export(&src, Format::Csv, true).unwrap(), None).unwrap();
        let c = &dst.folders[0].connections[0];
        assert_eq!((c.name.as_str(), c.port, c.password.as_deref()), ("web", 2222, Some("pw;\"x")));
        assert_eq!(dst.folders[0].name, "Prod");
    }

    #[test]
    fn imports_mremoteng_csv() {
        let csv = "\u{feff}Name;Id;Parent;NodeType;Description;Icon;Panel;Username;Password;Domain;Hostname;Port;Protocol\n\
                   SRV-AD01;a1;;Connection;DC;mRemoteNG;Production;admin;;CORP;10.0.0.10;3389;RDP\n\
                   web;a2;;Connection;;mRemoteNG;Production;root;;;10.0.1.21;22;SSH2\n\
                   telnet-box;a3;;Connection;;mRemoteNG;Labo;;;;10.9.9.9;23;Telnet\n\
                   old-box;a4;;Connection;;mRemoteNG;Labo;;;;10.9.9.8;513;Rlogin\n";
        let mut d = VaultData::default();
        let r = import(&mut d, Format::Csv, csv, None).unwrap();
        assert_eq!(r, ImportReport { imported: 3, skipped: 1, ..Default::default() });
        let prod = &d.folders[0];
        assert_eq!(prod.name, "Production");
        assert_eq!(prod.connections[0].username.as_deref(), Some("CORP\\admin"));
        assert_eq!(prod.connections[1].protocol, Protocol::Ssh);
    }

    #[test]
    fn comma_csv_without_port_uses_default() {
        let mut d = VaultData::default();
        import(&mut d, Format::Csv, "name,host,protocol\nbox,1.2.3.4,vnc\n", None).unwrap();
        assert_eq!(d.folders[0].name, "Importé");
        assert_eq!(d.folders[0].connections[0].port, 5900);
    }

    #[test]
    fn export_without_passwords_has_no_private_key() {
        let mut src = sample();
        src.folders[0].connections[0].private_key = Some("-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----".into());
        src.credentials.push(Credential { id: "k".into(), name: "k".into(), username: None, password: Some("credpw".into()), private_key: Some("CREDKEY".into()) });
        for format in [Format::Json, Format::Csv] {
            let out = export(&src, format, false).unwrap();
            assert!(!out.contains("PRIVATE KEY") && !out.contains("CREDKEY") && !out.contains("credpw") && !out.contains("pw;"), "{format:?} : {out}");
        }
        assert!(export(&src, Format::Json, true).unwrap().contains("PRIVATE KEY"));
        assert!(export(&src, Format::Xml, true).is_err());
    }

    #[test]
    fn json_import_keeps_jump_hosts_and_credentials_linked() {
        let mut src = sample();
        src.credentials.push(Credential { id: "k".into(), name: "Admin".into(), username: Some("adm".into()), password: Some("x".into()), private_key: None });
        let mut db = src.folders[0].connections[0].clone();
        db.id = "2".into();
        db.name = "db".into();
        db.jump_id = Some("1".into());
        db.credential_id = Some("k".into());
        src.folders[0].connections.push(db);
        let json = export(&src, Format::Json, true).unwrap();
        let mut dst = VaultData::default();
        // Deux imports successifs : chaque copie pointe vers SON bastion et SES identifiants.
        import(&mut dst, Format::Json, &json, None).unwrap();
        import(&mut dst, Format::Json, &json, None).unwrap();
        let conns = &dst.folders[0].connections;
        assert_eq!(conns.len(), 4);
        for pair in conns.chunks(2) {
            let (web, db) = (&pair[0], &pair[1]);
            assert_ne!(web.id, "1");
            assert_eq!(db.jump_id.as_deref(), Some(web.id.as_str()), "le bastion doit suivre la connexion importée");
            let cred = db.credential_id.as_ref().unwrap();
            assert!(dst.credentials.iter().any(|k| &k.id == cred));
        }
        assert_ne!(conns[1].credential_id, conns[3].credential_id);
    }

    #[test]
    fn bad_inputs_are_reported() {
        let mut d = VaultData::default();
        assert!(import(&mut d, Format::Json, "{pas du json", None).is_err());
        assert!(import(&mut d, Format::Csv, "name;protocol\nbox;ssh\n", None).is_err(), "sans colonne Hostname");
        let r = import(&mut d, Format::Csv, "host;protocol;port\n;ssh;22\n1.2.3.4;gopher;70\n1.2.3.5;ssh;abc\n", None).unwrap();
        assert_eq!(r, ImportReport { imported: 1, skipped: 2, ..Default::default() });
        assert_eq!(d.folders[0].connections[0].port, 22, "port illisible : port par défaut");
        assert_eq!(Format::from_path("C:\\export.JSON"), Some(Format::Json));
        assert_eq!(Format::from_path("confCons.xml"), Some(Format::Xml));
        assert_eq!(Format::from_path("notes.txt"), None);
    }

    #[test]
    fn csv_export_keeps_every_protocol() {
        let mut src = VaultData::default();
        for (i, p) in [Protocol::Rdp, Protocol::Ssh, Protocol::Vnc, Protocol::Web, Protocol::Telnet, Protocol::Serial].into_iter().enumerate() {
            let mut c = sample().folders[0].connections[0].clone();
            c.id = i.to_string();
            c.protocol = p;
            src.folder_mut_by_name("Tous").connections.push(c);
        }
        let mut dst = VaultData::default();
        let r = import(&mut dst, Format::Csv, &export(&src, Format::Csv, false).unwrap(), None).unwrap();
        assert_eq!(r, ImportReport { imported: 6, skipped: 0, ..Default::default() });
        let protos: Vec<_> = dst.folders[0].connections.iter().map(|c| c.protocol).collect();
        assert_eq!(protos, [Protocol::Rdp, Protocol::Ssh, Protocol::Vnc, Protocol::Web, Protocol::Telnet, Protocol::Serial]);
    }

    #[test]
    fn subfolders_survive_json_and_csv() {
        let mut src = sample();
        let mut c = src.folders[0].connections[0].clone();
        c.id = "2".into();
        src.folder_mut_by_name("Prod / Linux").connections.push(c);
        for format in [Format::Json, Format::Csv] {
            let mut dst = VaultData::default();
            import(&mut dst, format, &export(&src, format, false).unwrap(), None).unwrap();
            let prod = dst.folders.iter().find(|f| f.name == "Prod").unwrap();
            let linux = dst.folders.iter().find(|f| f.name == "Linux").unwrap();
            assert_eq!(linux.parent_id.as_deref(), Some(prod.id.as_str()), "{format:?}");
            assert_eq!(linux.connections.len(), 1);
        }
    }
}
