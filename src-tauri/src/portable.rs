//! Version portable : quand un dossier `LoggedIn-data` se trouve à côté de
//! l'exécutable, toutes les données de l'application y sont rangées (coffre,
//! réglages et cache de l'interface, journal) au lieu de %APPDATA% et
//! %LOCALAPPDATA%. On peut alors lancer LoggedIn depuis une clé USB sans
//! installation et sans laisser ces données sur le PC.

use std::{
    fs::OpenOptions,
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// Nom du dossier de données de la version portable (à côté de l'exécutable).
pub const DATA_DIR: &str = "LoggedIn-data";

/// Fichier posé par l'installeur Windows (NSIS) dans le dossier d'installation.
const INSTALLER_MARKER: &str = "uninstall.exe";

/// Page de téléchargement des versions (adresse fixe, jamais fournie par l'interface).
pub const RELEASES_URL: &str = "https://github.com/Kyriann/LoggedIn/releases/latest";

static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Dossier de données de la version portable, ou `None` pour la version installée.
pub fn root() -> Option<&'static Path> {
    ROOT.get_or_init(|| {
        let exe = std::env::current_exe().ok()?;
        root_for(&exe)
    })
    .as_deref()
}

pub fn is_portable() -> bool {
    root().is_some()
}

/// Dossier de données portable associé à cet exécutable, s'il existe. Un lien
/// symbolique ou une jonction n'est pas suivi : les données restent réellement
/// à côté de l'exécutable.
pub fn root_for(exe: &Path) -> Option<PathBuf> {
    let parent = exe.parent()?;
    // Version installée (l'installeur pose son désinstalleur à côté de l'exe) : le
    // mode portable est ignoré, pour qu'un dossier LoggedIn-data créé par erreur ou
    // par un autre programme ne remplace pas les données habituelles.
    if parent.join(INSTALLER_MARKER).exists() {
        return None;
    }
    let dir = parent.join(DATA_DIR);
    let meta = std::fs::symlink_metadata(&dir).ok()?;
    (meta.is_dir() && !meta.file_type().is_symlink()).then_some(dir)
}

/// Vérifie qu'on peut écrire dans le dossier (clé USB protégée en écriture,
/// dossier en lecture seule…) avant de démarrer.
pub fn check_writable(dir: &Path) -> std::io::Result<()> {
    let probe = dir.join(format!(".loggedin-write-test-{}", std::process::id()));
    OpenOptions::new().write(true).create_new(true).open(&probe)?;
    std::fs::remove_file(&probe)
}

/// Affiche une erreur bloquante au démarrage (avant que l'interface n'existe), puis quitte.
pub fn fatal(message: &str) -> ! {
    #[cfg(windows)]
    {
        use windows::{
            core::HSTRING,
            Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
        };
        unsafe {
            MessageBoxW(None, &HSTRING::from(message), &HSTRING::from("LoggedIn"), MB_OK | MB_ICONERROR);
        }
    }
    #[cfg(not(windows))]
    eprintln!("{message}");
    std::process::exit(1);
}

/// Message affiché quand le moteur WebView2 de Microsoft est absent (l'installeur
/// l'installe ; la version portable a besoin qu'il soit déjà présent).
#[cfg(windows)]
pub const WEBVIEW2_MISSING: &str = "LoggedIn a besoin de Microsoft Edge WebView2, qui n'est pas installé sur ce PC.\n\
Installez « WebView2 Runtime » (gratuit) depuis le site de Microsoft :\n\
https://developer.microsoft.com/microsoft-edge/webview2/\n\
ou utilisez l'installeur de LoggedIn, qui l'installe automatiquement.\n\n\
LoggedIn needs Microsoft Edge WebView2, which is not installed on this PC.\n\
Install the free \"WebView2 Runtime\" from Microsoft's website (link above),\n\
or use the LoggedIn installer, which installs it automatically.";

pub fn not_writable(dir: &Path, e: &std::io::Error) -> String {
    format!(
        "Version portable : impossible d'écrire dans le dossier de données\n{}\n({e})\n\n\
         Copiez LoggedIn sur un disque ou une clé USB accessible en écriture.\n\n\
         Portable version: the data folder is not writable.\n\
         Copy LoggedIn to a writable drive or USB stick.",
        dir.display()
    )
}

/// Ouvre la page de téléchargement des versions dans le navigateur par défaut.
#[cfg(windows)]
pub fn open_releases_page() -> Result<(), String> {
    use windows::{
        core::{HSTRING, w},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(RELEASES_URL), None, None, SW_SHOWNORMAL) };
    // ShellExecuteW renvoie une valeur > 32 en cas de succès.
    if r.0 as isize > 32 { Ok(()) } else { Err("Impossible d'ouvrir le navigateur.".into()) }
}

#[cfg(not(windows))]
pub fn open_releases_page() -> Result<(), String> {
    Err(format!("Ouvrez {RELEASES_URL} dans votre navigateur."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_version_has_no_data_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(root_for(&dir.path().join("LoggedIn.exe")), None);
    }

    #[test]
    fn data_folder_next_to_exe_enables_portable_mode() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(DATA_DIR)).unwrap();
        let root = root_for(&dir.path().join("LoggedIn.exe")).unwrap();
        assert_eq!(root, dir.path().join(DATA_DIR));
        check_writable(&root).unwrap();
        // Le test d'écriture ne laisse rien derrière lui.
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    }

    #[test]
    fn installed_copy_ignores_a_data_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(DATA_DIR)).unwrap();
        std::fs::write(dir.path().join(INSTALLER_MARKER), "").unwrap();
        assert_eq!(root_for(&dir.path().join("LoggedIn.exe")), None);
    }

    #[test]
    fn a_file_named_like_the_folder_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(DATA_DIR), "").unwrap();
        assert_eq!(root_for(&dir.path().join("LoggedIn.exe")), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_data_folder_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), dir.path().join(DATA_DIR)).unwrap();
        assert_eq!(root_for(&dir.path().join("LoggedIn.exe")), None);
    }
}
