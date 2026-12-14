//! Bureau à distance (RDP).
//!
//! Sous Windows, on utilise le client officiel (mstsc). Les identifiants du
//! coffre sont déposés temporairement dans le gestionnaire d'identifiants
//! Windows (jamais sur la ligne de commande ni dans un fichier), puis retirés
//! une fois la connexion lancée.
//! Sous Linux, on utilise FreeRDP (xfreerdp) s'il est installé.

#[cfg_attr(not(windows), allow(dead_code))]
pub struct RdpTarget {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    pub options: RdpOptions,
}

/// Options d'affichage et de redirection (paramètres de l'appli).
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RdpOptions {
    pub fullscreen: bool,
    /// 0 × 0 = taille automatique
    pub width: u32,
    pub height: u32,
    pub multimon: bool,
    pub clipboard: bool,
    pub drives: bool,
    pub printers: bool,
    /// "local", "remote" ou "off"
    pub audio: String,
    pub admin: bool,
    /// Fond d'écran du serveur (désactivé par défaut, comme mRemoteNG : plus fluide).
    pub wallpaper: bool,
}

impl Default for RdpOptions {
    fn default() -> Self {
        Self { fullscreen: true, width: 0, height: 0, multimon: false, clipboard: true, drives: false, printers: false, audio: "local".into(), admin: false, wallpaper: false }
    }
}

/// Refuse les caractères de contrôle : un saut de ligne dans l'hôte ou
/// l'utilisateur (fichier importé piégé) ajouterait des lignes au fichier .rdp,
/// par exemple pour partager les disques ou lancer un programme.
fn clean(s: &str, what: &str) -> Result<(), String> {
    if s.chars().any(|c| c.is_control()) {
        return Err(format!("{what} contient des caractères interdits."));
    }
    Ok(())
}

/// Contenu du fichier .rdp (aucun secret dedans).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn rdp_file(t: &RdpTarget) -> Result<String, String> {
    clean(&t.host, "L'hôte")?;
    if let Some(u) = &t.username {
        clean(u, "Le nom d'utilisateur")?;
    }
    let o = &t.options;
    let flag = |b: bool| if b { 1 } else { 0 };
    let mut lines = vec![
        format!("full address:s:{}:{}", t.host, t.port),
        format!("screen mode id:i:{}", if o.fullscreen { 2 } else { 1 }),
        format!("use multimon:i:{}", flag(o.multimon)),
        format!("redirectclipboard:i:{}", flag(o.clipboard)),
        format!("redirectprinters:i:{}", flag(o.printers)),
        format!("drivestoredirect:s:{}", if o.drives { "*" } else { "" }),
        format!("audiomode:i:{}", match o.audio.as_str() { "remote" => 1, "off" => 2, _ => 0 }),
        format!("administrative session:i:{}", flag(o.admin)),
        format!("disable wallpaper:i:{}", flag(!o.wallpaper)),
        "authentication level:i:2".into(),
        "prompt for credentials:i:0".into(),
        "autoreconnection enabled:i:1".into(),
    ];
    if o.width > 0 && o.height > 0 {
        lines.push(format!("desktopwidth:i:{}", o.width));
        lines.push(format!("desktopheight:i:{}", o.height));
        lines.push("smart sizing:i:1".into());
    } else {
        lines.push("dynamic resolution:i:1".into());
    }
    if let Some(u) = &t.username {
        lines.push(format!("username:s:{u}"));
    }
    Ok(lines.join("\r\n") + "\r\n")
}

#[cfg(windows)]
pub fn launch(t: RdpTarget) -> Result<(), String> {
    use std::{os::windows::process::CommandExt, process::Command, time::Duration};

    let safe: String = t.name.chars().map(|c| if c.is_alphanumeric() || c == '-' { c } else { '_' }).collect();
    let path = std::env::temp_dir().join(format!("loggedin-{safe}.rdp"));
    std::fs::write(&path, rdp_file(&t)?).map_err(|e| e.to_string())?;

    let target = format!("TERMSRV/{}", t.host);
    let stored = match (&t.username, &t.password) {
        (Some(u), Some(p)) if !p.is_empty() => {
            credentials::write(&target, u, p)?;
            true
        }
        _ => false,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = Command::new("mstsc.exe");
    cmd.arg(&path);
    if t.options.admin {
        cmd.arg("/admin");
    }
    cmd
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Impossible de lancer mstsc : {e}"))?;

    // Laisse à mstsc le temps de lire les identifiants, puis nettoie.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        if stored {
            credentials::delete(&target);
        }
        let _ = std::fs::remove_file(path);
    });
    Ok(())
}

#[cfg(windows)]
mod credentials {
    use windows_sys::Win32::Security::Credentials::{CredDeleteW, CredWriteW, CREDENTIALW, CRED_PERSIST_SESSION, CRED_TYPE_GENERIC};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write(target: &str, user: &str, password: &str) -> Result<(), String> {
        let mut target_w = wide(target);
        let mut user_w = wide(user);
        let mut blob: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let cred = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: target_w.as_mut_ptr(),
            Comment: std::ptr::null_mut(),
            LastWritten: unsafe { std::mem::zeroed() },
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_SESSION,
            AttributeCount: 0,
            Attributes: std::ptr::null_mut(),
            TargetAlias: std::ptr::null_mut(),
            UserName: user_w.as_mut_ptr(),
        };
        let ok = unsafe { CredWriteW(&cred, 0) };
        zeroize::Zeroize::zeroize(&mut blob);
        if ok == 0 {
            return Err("Impossible d'enregistrer les identifiants RDP dans Windows.".into());
        }
        Ok(())
    }

    pub fn delete(target: &str) {
        let target_w = wide(target);
        unsafe { CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) };
    }
}

#[cfg(not(windows))]
pub fn launch(t: RdpTarget) -> Result<(), String> {
    use std::{io::Write, process::{Command, Stdio}};

    let bin = ["xfreerdp3", "xfreerdp"]
        .into_iter()
        .find(|b| Command::new(b).arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok())
        .ok_or("Client RDP introuvable : installez FreeRDP (xfreerdp) pour ouvrir les connexions RDP sous Linux.")?;
    clean(&t.host, "L'hôte")?;
    if let Some(u) = &t.username {
        clean(u, "Le nom d'utilisateur")?;
    }
    let mut cmd = Command::new(bin);
    let o = &t.options;
    cmd.arg(format!("/v:{}:{}", t.host, t.port)).arg("/cert:tofu");
    if o.fullscreen {
        cmd.arg("/f");
    }
    if o.width > 0 && o.height > 0 {
        cmd.arg(format!("/size:{}x{}", o.width, o.height));
    } else {
        cmd.arg("/dynamic-resolution");
    }
    if o.multimon {
        cmd.arg("/multimon");
    }
    if o.clipboard {
        cmd.arg("+clipboard");
    }
    if o.drives {
        cmd.arg("/drive:home,~");
    }
    if o.printers {
        cmd.arg("/printer");
    }
    match o.audio.as_str() {
        "local" => { cmd.arg("/sound"); }
        "remote" => { cmd.arg("/audio-mode:1"); }
        _ => {}
    }
    if o.admin {
        cmd.arg("/admin");
    }
    if let Some(u) = &t.username {
        cmd.arg(format!("/u:{u}"));
    }
    // Le mot de passe passe par l'entrée standard, pas par la ligne de commande.
    cmd.arg("/from-stdin:force").stdin(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "{}", t.password.as_deref().unwrap_or(""));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rdp_file_rejects_injected_lines() {
        let t = |host: &str, user: &str| RdpTarget {
            name: "x".into(),
            host: host.into(),
            port: 3389,
            username: Some(user.into()),
            password: None,
            options: RdpOptions::default(),
        };
        assert!(rdp_file(&t("srv\r\ndrivestoredirect:s:*", "u")).is_err());
        assert!(rdp_file(&t("srv", "u\nalternate shell:s:cmd.exe")).is_err());
        assert!(rdp_file(&t("srv.corp.local", "CORP\\admin")).is_ok());
    }

    #[test]
    fn rdp_file_has_no_password() {
        let f = rdp_file(&RdpTarget {
            name: "srv".into(),
            host: "10.0.0.1".into(),
            port: 3390,
            username: Some("CORP\\admin".into()),
            password: Some("secret".into()),
            options: RdpOptions { width: 1600, height: 900, drives: true, admin: true, audio: "off".into(), ..Default::default() },
        })
        .unwrap();
        assert!(f.contains("full address:s:10.0.0.1:3390"));
        assert!(f.contains("username:s:CORP\\admin"));
        assert!(!f.contains("secret"));
        assert!(f.contains("desktopwidth:i:1600") && f.contains("desktopheight:i:900"));
        assert!(f.contains("drivestoredirect:s:*") && f.contains("audiomode:i:2") && f.contains("administrative session:i:1"));
        assert!(f.contains("disable wallpaper:i:1"));
    }
}
