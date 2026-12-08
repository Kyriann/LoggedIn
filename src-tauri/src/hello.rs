//! Déverrouillage du coffre par Windows Hello.
//!
//! Windows Hello garde une clé RSA dans le TPM, utilisable seulement après
//! vérification de l'utilisateur (visage, empreinte ou code PIN). On lui fait
//! signer un défi aléatoire : la signature (déterministe) donne, par SHA-256,
//! une clé qui chiffre la clé du coffre dans `hello.json`. Le mot de passe
//! maître n'est jamais stocké, et le fichier est inutilisable sans Windows Hello.

use aes_gcm::{
    Aes256Gcm, Key, Nonce,
    aead::{Aead, AeadCore, KeyInit, OsRng},
};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

#[derive(Debug, Serialize, Deserialize)]
pub struct HelloFile {
    challenge: String,
    nonce: String,
    wrapped: String,
}

fn bad(_: impl std::fmt::Debug) -> String {
    "Données Windows Hello illisibles : réactivez l'option dans les paramètres.".into()
}

/// Chiffre la clé du coffre avec une clé obtenue de `derive` pour un nouveau défi.
pub fn seal(
    vault_key: &[u8; 32],
    derive: impl FnOnce(&[u8]) -> Result<Zeroizing<[u8; 32]>, String>,
) -> Result<HelloFile, String> {
    let mut challenge = [0u8; 32];
    OsRng.fill_bytes(&mut challenge);
    let k = derive(&challenge)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(k.as_ref()));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let wrapped = cipher.encrypt(&nonce, vault_key.as_ref()).map_err(bad)?;
    Ok(HelloFile {
        challenge: B64.encode(challenge),
        nonce: B64.encode(nonce),
        wrapped: B64.encode(wrapped),
    })
}

/// Retrouve la clé du coffre (appelle `derive` sur le défi enregistré).
pub fn open(
    file: &HelloFile,
    derive: impl FnOnce(&[u8]) -> Result<Zeroizing<[u8; 32]>, String>,
) -> Result<Zeroizing<[u8; 32]>, String> {
    let challenge = B64.decode(&file.challenge).map_err(bad)?;
    let nonce = B64.decode(&file.nonce).map_err(bad)?;
    let wrapped = B64.decode(&file.wrapped).map_err(bad)?;
    if nonce.len() != 12 {
        return Err(bad(()));
    }
    let k = derive(&challenge)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(k.as_ref()));
    let plain = Zeroizing::new(
        cipher
            .decrypt(Nonce::from_slice(&nonce), wrapped.as_ref())
            .map_err(|_| "Windows Hello : la clé ne correspond plus, réactivez l'option dans les paramètres.".to_string())?,
    );
    let mut key = Zeroizing::new([0u8; 32]);
    if plain.len() != 32 {
        return Err(bad(()));
    }
    key.copy_from_slice(&plain);
    Ok(key)
}

#[cfg(windows)]
mod platform {
    use sha2::{Digest, Sha256};
    use windows::{
        core::{HSTRING, w},
        Security::Credentials::{KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus},
        Security::Cryptography::CryptographicBuffer,
        Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow},
    };
    use zeroize::Zeroizing;

    const ACCOUNT: &str = "LoggedIn";

    fn err(e: windows::core::Error) -> String { e.message().to_string() }

    pub(super) fn available() -> bool {
        KeyCredentialManager::IsSupportedAsync().and_then(|op| op.join()).unwrap_or(false)
    }

    fn bring_dialog_to_front() {
        std::thread::spawn(|| {
            for _ in 0..40 {
                std::thread::sleep(std::time::Duration::from_millis(75));
                if let Ok(hwnd) = unsafe { FindWindowW(w!("Credential Dialog Xaml Host"), None) } {
                    if !hwnd.is_invalid() {
                        let _ = unsafe { SetForegroundWindow(hwnd) };
                        break;
                    }
                }
            }
        });
    }

    fn status_msg(s: KeyCredentialStatus) -> String {
        match s {
            KeyCredentialStatus::UserCanceled => "Windows Hello : opération annulée.".into(),
            KeyCredentialStatus::NotFound => "Windows Hello : aucune clé trouvée, réactivez l'option dans les paramètres.".into(),
            KeyCredentialStatus::UserPrefersPassword => "Windows Hello : saisissez le mot de passe maître.".into(),
            KeyCredentialStatus::SecurityDeviceLocked => "Windows Hello : appareil de sécurité verrouillé.".into(),
            _ => format!("Windows Hello : échec ({}).", s.0),
        }
    }

    pub(super) fn create() -> Result<(), String> {
        bring_dialog_to_front();
        let r = KeyCredentialManager::RequestCreateAsync(&HSTRING::from(ACCOUNT), KeyCredentialCreationOption::ReplaceExisting)
            .and_then(|op| op.join())
            .map_err(err)?;
        let s = r.Status().map_err(err)?;
        if s != KeyCredentialStatus::Success { return Err(status_msg(s)); }
        Ok(())
    }

    pub(super) fn derive(challenge: &[u8]) -> Result<Zeroizing<[u8; 32]>, String> {
        let opened = KeyCredentialManager::OpenAsync(&HSTRING::from(ACCOUNT)).and_then(|op| op.join()).map_err(err)?;
        let s = opened.Status().map_err(err)?;
        if s != KeyCredentialStatus::Success { return Err(status_msg(s)); }
        let cred = opened.Credential().map_err(err)?;
        let buf = CryptographicBuffer::CreateFromByteArray(challenge).map_err(err)?;
        bring_dialog_to_front();
        let signed = cred.RequestSignAsync(&buf).and_then(|op| op.join()).map_err(err)?;
        let s = signed.Status().map_err(err)?;
        if s != KeyCredentialStatus::Success { return Err(status_msg(s)); }
        let mut sig = windows::core::Array::<u8>::new();
        CryptographicBuffer::CopyToByteArray(&signed.Result().map_err(err)?, &mut sig).map_err(err)?;
        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(&Sha256::digest(&sig[..]));
        Ok(key)
    }

    pub(super) fn delete() {
        let _ = KeyCredentialManager::DeleteAsync(&HSTRING::from(ACCOUNT)).and_then(|op| op.join());
    }

}

#[cfg(not(windows))]
mod platform {
    use zeroize::Zeroizing;
    const NA: &str = "Windows Hello n'est disponible que sous Windows.";
    pub(super) fn available() -> bool {
        false
    }
    pub(super) fn create() -> Result<(), String> {
        Err(NA.into())
    }
    pub(super) fn derive(_: &[u8]) -> Result<Zeroizing<[u8; 32]>, String> {
        Err(NA.into())
    }
    pub(super) fn delete() {}
}

/// Windows Hello est-il configuré sur cet appareil ?
pub fn available() -> bool {
    platform::available()
}

/// Crée (ou remplace) la clé Windows Hello de LoggedIn : demande une vérification.
pub fn create() -> Result<(), String> {
    platform::create()
}

/// Fait signer `challenge` par Windows Hello (demande une vérification) et en tire une clé.
pub fn derive(challenge: &[u8]) -> Result<Zeroizing<[u8; 32]>, String> {
    platform::derive(challenge)
}

/// Supprime la clé Windows Hello de LoggedIn.
pub fn delete() {
    platform::delete()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(secret: u8) -> impl Fn(&[u8]) -> Result<Zeroizing<[u8; 32]>, String> {
        move |c: &[u8]| {
            let mut k = Zeroizing::new([secret; 32]);
            k[0] ^= c[0];
            Ok(k)
        }
    }

    #[test]
    fn seal_then_open_roundtrip() {
        let vk = [7u8; 32];
        let f = seal(&vk, fake(1)).unwrap();
        assert_eq!(*open(&f, fake(1)).unwrap(), vk);
        assert!(open(&f, fake(2)).is_err(), "une autre clé Hello ne doit pas ouvrir le coffre");
    }
}
