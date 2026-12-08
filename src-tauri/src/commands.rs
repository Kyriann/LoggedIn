//! Commandes appelées par l'interface (via `invoke`).

use std::{path::PathBuf, sync::Mutex};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{
    model::{new_id, non_empty, Connection, ConnectionInput, ConnectionView, Folder, FolderView, VaultData},
    transfer::{self, Format, ImportReport},
    vault::Vault,
};

#[derive(Default)]
pub struct AppState {
    vault: Mutex<Option<Vault>>,
}

type Res<T> = Result<T, String>;

fn vault_path(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("vault.lgv"))
}

/// Exécute `f` sur le coffre déverrouillé.
fn with_vault<T>(state: &State<AppState>, f: impl FnOnce(&mut Vault) -> Res<T>) -> Res<T> {
    let mut guard = state.vault.lock().map_err(|e| e.to_string())?;
    let vault = guard.as_mut().ok_or("Le coffre est verrouillé.")?;
    f(vault)
}

fn save(v: &Vault) -> Res<()> {
    v.save().map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    exists: bool,
    unlocked: bool,
}

#[tauri::command]
pub fn vault_status(app: AppHandle, state: State<AppState>) -> Res<VaultStatus> {
    Ok(VaultStatus {
        exists: Vault::exists(&vault_path(&app)?),
        unlocked: state.vault.lock().map_err(|e| e.to_string())?.is_some(),
    })
}

#[tauri::command]
pub async fn vault_create(app: AppHandle, state: State<'_, AppState>, password: String) -> Res<()> {
    let data = VaultData {
        folders: vec![Folder { id: new_id(), name: "Mes connexions".into(), connections: vec![] }],
    };
    let vault = Vault::create(&vault_path(&app)?, &password, data).map_err(|e| e.to_string())?;
    *state.vault.lock().map_err(|e| e.to_string())? = Some(vault);
    Ok(())
}

#[tauri::command]
pub async fn vault_unlock(app: AppHandle, state: State<'_, AppState>, password: String) -> Res<()> {
    let vault = Vault::unlock(&vault_path(&app)?, &password).map_err(|e| e.to_string())?;
    *state.vault.lock().map_err(|e| e.to_string())? = Some(vault);
    Ok(())
}

#[tauri::command]
pub fn vault_lock(state: State<AppState>) -> Res<()> {
    // Le `Drop` du coffre efface la clé et les mots de passe de la mémoire.
    *state.vault.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
pub fn list_connections(state: State<AppState>) -> Res<Vec<FolderView>> {
    with_vault(&state, |v| Ok(v.data.view()))
}

#[tauri::command]
pub fn save_connection(state: State<AppState>, input: ConnectionInput) -> Res<ConnectionView> {
    with_vault(&state, |v| {
        let name = input.name.trim().to_string();
        let host = input.host.trim().to_string();
        if name.is_empty() || host.is_empty() {
            return Err("Le nom et l'hôte sont obligatoires.".into());
        }
        if !v.data.folders.iter().any(|f| f.id == input.folder_id) {
            return Err("Dossier introuvable.".into());
        }
        // Retire l'ancienne version (elle peut changer de dossier) en gardant son mot de passe.
        let mut previous_password = None;
        if let Some(id) = &input.id {
            for f in &mut v.data.folders {
                if let Some(i) = f.connections.iter().position(|c| &c.id == id) {
                    previous_password = f.connections[i].password.take();
                    f.connections.remove(i);
                }
            }
        }
        let conn = Connection {
            id: input.id.clone().unwrap_or_else(new_id),
            name,
            protocol: input.protocol,
            host,
            port: input.port.filter(|p| *p != 0).unwrap_or(input.protocol.default_port()),
            username: non_empty(input.username),
            password: match input.password {
                None => previous_password,
                Some(p) if p.is_empty() => None,
                Some(p) => Some(p),
            },
            description: non_empty(input.description),
        };
        let view = ConnectionView::from(&conn);
        v.data.folders.iter_mut().find(|f| f.id == input.folder_id).unwrap().connections.push(conn);
        save(v)?;
        Ok(view)
    })
}

#[tauri::command]
pub fn delete_connection(state: State<AppState>, id: String) -> Res<()> {
    with_vault(&state, |v| {
        for f in &mut v.data.folders {
            f.connections.retain(|c| c.id != id);
        }
        save(v)
    })
}

#[tauri::command]
pub fn save_folder(state: State<AppState>, id: Option<String>, name: String) -> Res<()> {
    with_vault(&state, |v| {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err("Le nom du dossier est obligatoire.".into());
        }
        match id.and_then(|id| v.data.folders.iter_mut().find(|f| f.id == id)) {
            Some(f) => f.name = name,
            None => v.data.folders.push(Folder { id: new_id(), name, connections: vec![] }),
        }
        save(v)
    })
}

#[tauri::command]
pub fn delete_folder(state: State<AppState>, id: String) -> Res<()> {
    with_vault(&state, |v| {
        if v.data.folders.iter().any(|f| f.id == id && !f.connections.is_empty()) {
            return Err("Videz le dossier avant de le supprimer.".into());
        }
        v.data.folders.retain(|f| f.id != id);
        save(v)
    })
}

fn format_of(path: &str) -> Res<Format> {
    Format::from_path(path).ok_or_else(|| "Format non pris en charge : utilisez un fichier .json ou .csv.".into())
}

#[tauri::command]
pub fn export_vault(state: State<AppState>, path: String, include_passwords: bool) -> Res<usize> {
    with_vault(&state, |v| {
        let content = transfer::export(&v.data, format_of(&path)?, include_passwords)?;
        std::fs::write(&path, content).map_err(|e| e.to_string())?;
        Ok(v.data.connection_count())
    })
}

#[tauri::command]
pub fn import_vault(state: State<AppState>, path: String) -> Res<ImportReport> {
    let format = format_of(&path)?;
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    with_vault(&state, |v| {
        let report = transfer::import(&mut v.data, format, &content)?;
        save(v)?;
        Ok(report)
    })
}
