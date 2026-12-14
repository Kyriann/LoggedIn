//! Captures d'écran des sessions : enregistrées en PNG dans Images/LoggedIn.
//!
//! La capture n'est faite qu'à la demande (bouton de l'interface). Le contenu n'est
//! jamais journalisé ni envoyé ailleurs ; le fichier ne quitte pas ce PC.

use std::{
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
};

/// Taille maximale acceptée (une capture 8K non compressée reste bien en dessous).
const MAX_BYTES: usize = 64 * 1024 * 1024;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_NAME_CHARS: usize = 100;

/// Dossier des captures de la version installée : Images/LoggedIn de l'utilisateur
/// (la version portable les range dans LoggedIn-data/Captures).
pub fn folder(pictures: &Path) -> PathBuf {
    pictures.join("LoggedIn")
}

/// Décode le nom transmis en en-tête (encodeURIComponent).
pub fn decode_name(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Nom de fichier sûr : lettres, chiffres, espace, point, tiret et souligné seulement
/// (aucun séparateur de dossier), sans point ni espace aux extrémités.
pub fn sanitize_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '.' | '-' | '_') { c } else { '_' })
        .take(MAX_NAME_CHARS)
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ');
    if trimmed.is_empty() { "capture".into() } else { trimmed.into() }
}

/// Enregistre l'image dans `dir` (créé s'il n'existe pas) sans jamais écraser un
/// fichier existant. Renvoie le chemin du fichier écrit.
pub fn save(dir: &Path, name: &str, png: &[u8]) -> Result<PathBuf, String> {
    if png.len() > MAX_BYTES {
        return Err("Capture trop volumineuse.".into());
    }
    if !png.starts_with(PNG_SIGNATURE) {
        return Err("Image de capture invalide.".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("Impossible de créer le dossier des captures : {e}"))?;
    let base = sanitize_name(name);
    for n in 1..1000 {
        let file = if n == 1 { format!("{base}.png") } else { format!("{base} ({n}).png") };
        let path = dir.join(file);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                f.write_all(png).map_err(|e| format!("Impossible d'enregistrer la capture : {e}"))?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Impossible d'enregistrer la capture : {e}")),
        }
    }
    Err("Impossible d'enregistrer la capture : trop de fichiers du même nom.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nreste";

    #[test]
    fn name_cannot_escape_folder() {
        assert_eq!(sanitize_name("../../Windows/x"), "_.._Windows_x");
        assert_eq!(sanitize_name("a\\b:c*?\"<>|"), "a_b_c______");
        assert_eq!(sanitize_name(" .. "), "capture");
        assert_eq!(sanitize_name("Serveur ÉTÉ 2026-12-14 18-05-03"), "Serveur ÉTÉ 2026-12-14 18-05-03");
        assert_eq!(sanitize_name(&"x".repeat(300)).len(), MAX_NAME_CHARS);
    }

    #[test]
    fn decodes_uri_component() {
        assert_eq!(decode_name("Serveur%20%C3%89T%C3%89"), "Serveur ÉTÉ");
        assert_eq!(decode_name("%2F%2E%2E"), "/..");
        assert_eq!(decode_name("bad%2"), "bad%2");
        assert_eq!(decode_name("%zz"), "%zz");
    }

    #[test]
    fn saves_png_without_overwriting() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = folder(tmp.path());
        let a = save(&dir, "srv", PNG).unwrap();
        let b = save(&dir, "srv", PNG).unwrap();
        assert_eq!(a, dir.join("srv.png"));
        assert_eq!(b, dir.join("srv (2).png"));
        assert_eq!(std::fs::read(&a).unwrap(), PNG);
    }

    #[test]
    fn rejects_non_png_and_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(save(tmp.path(), "x", b"GIF89a").is_err());
        let p = save(tmp.path(), "../evil", PNG).unwrap();
        assert_eq!(p.parent().unwrap(), tmp.path());
    }
}
