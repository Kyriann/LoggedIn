//! Coffre chiffré : toutes les connexions et leurs mots de passe sont stockés
//! dans un seul fichier, chiffré en AES-256-GCM avec une clé dérivée du mot
//! de passe maître par Argon2id. Le mot de passe maître n'est jamais écrit.

use std::{fs, path::{Path, PathBuf}};

use aes_gcm::{aead::{Aead, AeadCore, KeyInit, OsRng}, Aes256Gcm, Key, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::model::VaultData;

pub const MIN_PASSWORD_LEN: usize = 8;

/// Mots de passe parmi les plus utilisés (liste publique NCSC « 100k most used »,
/// via SecLists, licence MIT), gardés à partir de 8 caractères, en minuscules,
/// plus quelques mots de passe courants en français.
const COMMON_PASSWORDS: &str = include_str!("common-passwords.txt");

/// Vrai si le mot de passe est trop courant pour protéger le coffre : présent
/// dans la liste (sans tenir compte des majuscules ni des chiffres ou symboles
/// ajoutés au début ou à la fin, ex. « Password2024! »), ou fait d'un même
/// petit motif répété (« aaaaaaaa », « abcabcabc », « 12121212 »).
pub fn is_common_password(password: &str) -> bool {
    let lower = password.trim().to_lowercase();
    let in_list = |s: &str| s.chars().count() >= MIN_PASSWORD_LEN && COMMON_PASSWORDS.lines().any(|l| l == s);
    let decor = |c: char| !c.is_alphabetic();
    let core = lower.trim_matches(decor);
    if in_list(&lower) || in_list(core) || in_list(lower.trim_end_matches(decor)) {
        return true;
    }
    let chars: Vec<char> = lower.chars().collect();
    (1..=3).any(|n| chars.len() >= 2 * n && chars.iter().enumerate().all(|(i, c)| *c == chars[i % n]))
}

/// Règles du nouveau mot de passe maître (création ou changement). Elles ne
/// s'appliquent pas au déverrouillage : un coffre existant s'ouvre toujours.
fn check_new_password(password: &str) -> Result<(), VaultError> {
    if password.chars().count() < MIN_PASSWORD_LEN {
        return Err(VaultError::PasswordTooShort);
    }
    if is_common_password(password) {
        return Err(VaultError::PasswordTooCommon);
    }
    Ok(())
}
const FORMAT: &str = "loggedin-vault";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct KdfParams {
    m_cost: u32,
    t_cost: u32,
    p_cost: u32,
}

impl KdfParams {
    fn recommended() -> Self {
        // Au-dessus du minimum OWASP (19 Mio, 2 itérations) : 64 Mio, 3 itérations,
        // pour ralentir davantage une attaque hors ligne sur le fichier du coffre.
        // Les coffres existants gardent leurs paramètres jusqu'au prochain
        // changement de mot de passe (ils sont enregistrés dans le fichier).
        Self { m_cost: 64 * 1024, t_cost: 3, p_cost: 1 }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct VaultFile {
    format: String,
    version: u32,
    kdf: KdfParams,
    salt: String,
    nonce: String,
    ciphertext: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum VaultError {
    WrongPassword,
    PasswordTooShort,
    PasswordTooCommon,
    AlreadyExists,
    NotFound,
    Corrupted(String),
    Io(String),
}

impl std::fmt::Display for VaultError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VaultError::WrongPassword => write!(f, "Mot de passe maître incorrect."),
            VaultError::PasswordTooShort => write!(f, "Le mot de passe maître doit faire au moins {MIN_PASSWORD_LEN} caractères."),
            VaultError::PasswordTooCommon => write!(f, "Ce mot de passe maître est trop courant : choisissez-en un plus difficile à deviner."),
            VaultError::AlreadyExists => write!(f, "Un coffre existe déjà."),
            VaultError::NotFound => write!(f, "Aucun coffre n'a encore été créé."),
            VaultError::Corrupted(e) => write!(f, "Fichier du coffre illisible : {e}"),
            VaultError::Io(e) => write!(f, "Erreur d'accès au fichier : {e}"),
        }
    }
}

fn io(e: std::io::Error) -> VaultError {
    VaultError::Io(e.to_string())
}

/// Coffre déverrouillé, gardé en mémoire tant que l'application est ouverte.
pub struct Vault {
    path: PathBuf,
    kdf: KdfParams,
    salt: Vec<u8>,
    key: Zeroizing<[u8; 32]>,
    pub data: VaultData,
}

fn derive_key(password: &str, salt: &[u8], kdf: &KdfParams) -> Result<Zeroizing<[u8; 32]>, VaultError> {
    let params = Params::new(kdf.m_cost, kdf.t_cost, kdf.p_cost, Some(32))
        .map_err(|e| VaultError::Corrupted(e.to_string()))?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| VaultError::Corrupted(e.to_string()))?;
    Ok(key)
}

impl Vault {
    pub fn exists(path: &Path) -> bool {
        path.is_file()
    }

    pub fn create(path: &Path, password: &str, data: VaultData) -> Result<Self, VaultError> {
        if Self::exists(path) {
            return Err(VaultError::AlreadyExists);
        }
        check_new_password(password)?;
        let kdf = KdfParams::recommended();
        let mut salt = vec![0u8; 16];
        OsRng.fill_bytes(&mut salt);
        let key = derive_key(password, &salt, &kdf)?;
        let vault = Vault { path: path.to_path_buf(), kdf, salt, key, data };
        vault.save()?;
        Ok(vault)
    }

    pub fn unlock(path: &Path, password: &str) -> Result<Self, VaultError> {
        Self::open(path, |salt, kdf| derive_key(password, salt, kdf))
    }

    /// Déverrouille avec la clé elle-même (obtenue par Windows Hello).
    pub fn unlock_with_key(path: &Path, key: Zeroizing<[u8; 32]>) -> Result<Self, VaultError> {
        Self::open(path, |_, _| Ok(key))
    }

    /// Clé de chiffrement du coffre (pour la protéger par Windows Hello).
    pub fn key(&self) -> &[u8; 32] {
        &self.key
    }

    fn open(
        path: &Path,
        key_for: impl FnOnce(&[u8], &KdfParams) -> Result<Zeroizing<[u8; 32]>, VaultError>,
    ) -> Result<Self, VaultError> {
        if !Self::exists(path) {
            return Err(VaultError::NotFound);
        }
        let raw = fs::read_to_string(path).map_err(io)?;
        let file: VaultFile = serde_json::from_str(&raw).map_err(|e| VaultError::Corrupted(e.to_string()))?;
        if file.format != FORMAT {
            return Err(VaultError::Corrupted("format inconnu".into()));
        }
        let decode = |s: &str| B64.decode(s).map_err(|e| VaultError::Corrupted(e.to_string()));
        let salt = decode(&file.salt)?;
        let nonce = decode(&file.nonce)?;
        let ciphertext = decode(&file.ciphertext)?;
        if nonce.len() != 12 {
            return Err(VaultError::Corrupted("nonce invalide".into()));
        }
        let key = key_for(&salt, &file.kdf)?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key.as_ref()));
        // AES-GCM authentifie les données : un mauvais mot de passe ou un fichier
        // modifié donnent tous les deux une erreur de déchiffrement.
        let mut plain = cipher
            .decrypt(Nonce::from_slice(&nonce), ciphertext.as_ref())
            .map_err(|_| VaultError::WrongPassword)?;
        let data = serde_json::from_slice(&plain).map_err(|e| VaultError::Corrupted(e.to_string()));
        plain.zeroize();
        Ok(Vault { path: path.to_path_buf(), kdf: file.kdf, salt, key, data: data? })
    }

    /// Change le mot de passe maître : nouveau sel, nouvelle clé, ré-écriture du fichier.
    pub fn change_password(&mut self, current: &str, new: &str) -> Result<(), VaultError> {
        let check = derive_key(current, &self.salt, &self.kdf)?;
        if check.as_ref() != self.key.as_ref() {
            return Err(VaultError::WrongPassword);
        }
        check_new_password(new)?;
        let mut salt = vec![0u8; 16];
        OsRng.fill_bytes(&mut salt);
        let kdf = KdfParams::recommended();
        let key = derive_key(new, &salt, &kdf)?;
        let (old_salt, old_kdf, old_key) = (std::mem::replace(&mut self.salt, salt), std::mem::replace(&mut self.kdf, kdf), std::mem::replace(&mut self.key, key));
        if let Err(e) = self.save() {
            // En cas d'échec d'écriture, on garde l'ancien mot de passe.
            (self.salt, self.kdf, self.key) = (old_salt, old_kdf, old_key);
            return Err(e);
        }
        Ok(())
    }

    /// Chiffre et écrit le coffre (écriture atomique via un fichier temporaire).
    pub fn save(&self) -> Result<(), VaultError> {
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(self.key.as_ref()));
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let plain = Zeroizing::new(serde_json::to_vec(&self.data).map_err(|e| VaultError::Corrupted(e.to_string()))?);
        let ciphertext = cipher
            .encrypt(&nonce, plain.as_ref())
            .map_err(|e| VaultError::Corrupted(e.to_string()))?;
        let file = VaultFile {
            format: FORMAT.into(),
            version: 1,
            kdf: self.kdf.clone(),
            salt: B64.encode(&self.salt),
            nonce: B64.encode(nonce),
            ciphertext: B64.encode(ciphertext),
        };
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(io)?;
        }
        let tmp = self.path.with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&file).unwrap()).map_err(io)?;
        fs::rename(&tmp, &self.path).map_err(io)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Connection, Folder, Protocol};

    fn sample() -> VaultData {
        VaultData {
            known_hosts: Default::default(),
            credentials: vec![],
            snippets: vec![],
            snippet_folders: vec![],
            history: vec![],
            snippets_seeded: false,
            folders: vec![Folder {
                id: "f".into(),
                name: "Prod".into(),
                parent_id: None,
                connections: vec![Connection {
                    favorite: false,
                    tunnels: Vec::new(),
                    jump_id: None,
                    mac: None,
                    baud: None,
                    id: "c".into(),
                    name: "srv".into(),
                    protocol: Protocol::Ssh,
                    host: "10.0.0.1".into(),
                    port: 22,
                    username: Some("root".into()),
                    password: Some("S3cr3t!".into()),
                    private_key: None,
                    description: None,
                    credential_id: None,
                }],
            }],
        }
    }

    #[test]
    fn roundtrip_and_file_is_encrypted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        Vault::create(&path, "motdepasse-maitre", sample()).unwrap();
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("S3cr3t!") && !raw.contains("10.0.0.1"), "le fichier ne doit rien contenir en clair");
        let v = Vault::unlock(&path, "motdepasse-maitre").unwrap();
        assert_eq!(v.data, sample());
    }

    #[test]
    fn wrong_password_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        Vault::create(&path, "motdepasse-maitre", sample()).unwrap();
        assert_eq!(Vault::unlock(&path, "mauvais-mdp").err(), Some(VaultError::WrongPassword));
    }

    #[test]
    fn tampered_file_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        Vault::create(&path, "motdepasse-maitre", sample()).unwrap();
        let mut f: VaultFile = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let mut ct = B64.decode(&f.ciphertext).unwrap();
        ct[0] ^= 1;
        f.ciphertext = B64.encode(ct);
        fs::write(&path, serde_json::to_string(&f).unwrap()).unwrap();
        assert!(Vault::unlock(&path, "motdepasse-maitre").is_err());
    }

    #[test]
    fn change_master_password() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        let mut v = Vault::create(&path, "ancien-mot-de-passe", sample()).unwrap();
        assert_eq!(v.change_password("faux-mot-de-passe", "nouveau-mdp-123").err(), Some(VaultError::WrongPassword));
        v.change_password("ancien-mot-de-passe", "nouveau-mdp-123").unwrap();
        assert_eq!(Vault::unlock(&path, "ancien-mot-de-passe").err(), Some(VaultError::WrongPassword));
        assert_eq!(Vault::unlock(&path, "nouveau-mdp-123").unwrap().data, sample());
    }

    #[test]
    fn short_password_and_existing_vault_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        assert_eq!(Vault::create(&path, "court", VaultData::default()).err(), Some(VaultError::PasswordTooShort));
        Vault::create(&path, "motdepasse-maitre", VaultData::default()).unwrap();
        assert_eq!(Vault::create(&path, "motdepasse-maitre", VaultData::default()).err(), Some(VaultError::AlreadyExists));
    }

    #[test]
    fn common_passwords_refused() {
        for p in ["password", "12345678", "Password2024!", "AZERTY123", "motdepasse", "  qwerty123 ", "iloveyou", "aaaaaaaa", "abcabcabc", "12121212", "!!Sunshine!!"] {
            assert!(is_common_password(p), "{p} devrait être refusé");
        }
        for p in ["ancien-mot-de-passe", "Tr3s-l0ng-et-unique", "cheval-agrafe-batterie", "k7#Vq2!mPz", "abcdabce"] {
            assert!(!is_common_password(p), "{p} devrait être accepté");
        }
    }

    #[test]
    fn common_password_refused_on_create_and_change_but_vault_still_opens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.lgv");
        assert_eq!(Vault::create(&path, "Password1", VaultData::default()).err(), Some(VaultError::PasswordTooCommon));
        assert!(!path.exists());
        let mut v = Vault::create(&path, "ancien-mot-de-passe", VaultData::default()).unwrap();
        assert_eq!(v.change_password("ancien-mot-de-passe", "12345678").err(), Some(VaultError::PasswordTooCommon));
        assert!(Vault::unlock(&path, "ancien-mot-de-passe").is_ok());

        // Coffre créé avant cette règle avec un mot de passe courant : il s'ouvre toujours.
        let old = dir.path().join("ancien.lgv");
        let kdf = KdfParams::recommended();
        let salt = vec![7u8; 16];
        let key = derive_key("password", &salt, &kdf).unwrap();
        Vault { path: old.clone(), kdf, salt, key, data: sample() }.save().unwrap();
        let mut legacy = Vault::unlock(&old, "password").unwrap();
        legacy.change_password("password", "cheval-agrafe-batterie").unwrap();
    }
}
