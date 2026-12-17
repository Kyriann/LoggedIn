//! Commandes appelées par l'interface (via `invoke`).

use std::{collections::HashMap, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, ipc::Channel};
use tokio::sync::mpsc::UnboundedSender;
use zeroize::Zeroizing;

use crate::{
    model::{
        Connection, ConnectionInput, ConnectionView, Credential, CredentialInput, CredentialView,
        Folder, FolderView, LogEntry, LogEvent, Protocol, Snippet, SnippetFolder, VaultData, host_key, new_id, non_empty,
    },
    hello, rdp, rdp_embedded, sftp, ssh, tunnel,
    transfer::{self, Format, ImportReport},
    vault::Vault,
    vnc,
};

pub struct SshSession {
    input: UnboundedSender<ssh::SshInput>,
    handle: ssh::SshHandle,
    tunnels: Vec<tokio::task::JoinHandle<()>>,
    /// Connexion d'origine (sans mot de passe), pour le journal.
    conn: Connection,
    /// Session vers le bastion, à garder ouverte tant que cette session vit.
    _jump: Option<std::sync::Arc<russh::client::Handle<ssh::Handler>>>,
}

impl Drop for SshSession {
    fn drop(&mut self) {
        // Ferme les ports locaux des redirections.
        for t in &self.tunnels {
            t.abort();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshOpened {
    session_id: String,
    tunnels: Vec<tunnel::TunnelStatus>,
}

#[derive(Default)]
pub struct AppState {
    vault: Mutex<Option<Vault>>,
    ssh_sessions: Mutex<HashMap<String, SshSession>>,
    /// Sessions Telnet et série (mêmes saisies que SSH).
    term_sessions: Mutex<HashMap<String, (UnboundedSender<ssh::SshInput>, Connection)>>,
    sftp_sessions:
        tokio::sync::Mutex<HashMap<String, std::sync::Arc<russh_sftp::client::SftpSession>>>,
    rdp_sessions: Mutex<HashMap<String, UnboundedSender<rdp_embedded::Command>>>,
}

type Res<T> = Result<T, String>;

fn vault_path(app: &AppHandle) -> Res<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("vault.lgv"))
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

/// Ajoute une ligne au journal des connexions (erreurs ignorées : le journal ne doit pas bloquer une session).
fn log_event(state: &State<AppState>, c: &Connection, event: LogEvent, detail: Option<String>) {
    let _ = with_vault(state, |v| {
        v.data.log(c, event, detail);
        save(v)
    });
}

/// Copie d'une connexion sans ses secrets.
fn without_secrets(c: &Connection) -> Connection {
    let mut c = c.clone();
    c.password = None;
    c.private_key = None;
    c
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// Version portable (données dans LoggedIn-data à côté de l'exécutable).
    portable: bool,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo { portable: crate::portable::is_portable() }
}

/// Ouvre la page de téléchargement des versions (mise à jour de la version portable,
/// qui ne peut pas s'installer toute seule).
#[tauri::command]
pub fn open_releases_page() -> Res<()> {
    crate::portable::open_releases_page()
}

/// Enregistre une capture d'écran de session (PNG envoyé tel quel, nom en en-tête)
/// dans Images/LoggedIn (LoggedIn-data/Captures en version portable). Renvoie le chemin du fichier. Rien n'est journalisé.
#[tauri::command]
pub async fn screenshot_save(app: AppHandle, request: tauri::ipc::Request<'_>) -> Res<String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else {
        return Err("Image de capture invalide.".into());
    };
    let name = request
        .headers()
        .get("x-capture-name")
        .and_then(|v| v.to_str().ok())
        .map(crate::screenshot::decode_name)
        .unwrap_or_default();
    // Version portable : les captures restent avec ses données (LoggedIn-data/Captures), rien sur le PC.
    let dir = match crate::portable::root() {
        Some(root) => root.join("Captures"),
        None => crate::screenshot::folder(&app.path().picture_dir().map_err(|_| "Dossier Images introuvable.".to_string())?),
    };
    let path = crate::screenshot::save(&dir, &name, png)?;
    Ok(path.to_string_lossy().into_owned())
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

/// Indique si un futur mot de passe maître serait refusé comme trop courant
/// (jauge de force de l'écran de création). Ne touche pas au coffre.
#[tauri::command]
pub fn vault_password_is_common(password: String) -> bool {
    crate::vault::is_common_password(&password)
}

#[tauri::command]
pub async fn vault_create(app: AppHandle, state: State<'_, AppState>, password: String) -> Res<()> {
    let mut data = VaultData {
        folders: vec![Folder {
            id: new_id(),
            name: "Mes connexions".into(),
            parent_id: None,
            connections: vec![],
        }],
        ..Default::default()
    };
    data.seed_snippets();
    let vault = Vault::create(&vault_path(&app)?, &password, data).map_err(|e| e.to_string())?;
    *state.vault.lock().map_err(|e| e.to_string())? = Some(vault);
    Ok(())
}

/// Ajoute une fois les commandes courantes au coffre ouvert (coffres créés avant leur arrivée).
fn seed_snippets(vault: &mut Vault) {
    if vault.data.seed_snippets()
        && let Err(e) = vault.save()
    {
        log::warn!("Commandes courantes non enregistrées : {e}");
    }
}

#[tauri::command]
pub async fn vault_unlock(app: AppHandle, state: State<'_, AppState>, password: String) -> Res<()> {
    let mut vault = Vault::unlock(&vault_path(&app)?, &password).map_err(|e| e.to_string())?;
    seed_snippets(&mut vault);
    *state.vault.lock().map_err(|e| e.to_string())? = Some(vault);
    Ok(())
}

#[tauri::command]
pub fn vault_lock(app: AppHandle, state: State<AppState>) -> Res<()> {
    // Le `Drop` du coffre efface la clé et les mots de passe de la mémoire.
    *state.vault.lock().map_err(|e| e.to_string())? = None;
    // Verrouiller ferme aussi toutes les sessions SSH ouvertes.
    for (_, s) in state
        .ssh_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .drain()
    {
        let _ = s.input.send(ssh::SshInput::Close);
    }
    for (_, (tx, _)) in state.term_sessions.lock().map_err(|e| e.to_string())?.drain() {
        let _ = tx.send(ssh::SshInput::Close);
    }
    if let Ok(mut sftp) = state.sftp_sessions.try_lock() {
        sftp.clear();
    }
    for (_, s) in state
        .rdp_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .drain()
    {
        let _ = s.send(rdp_embedded::Command::Close);
    }
    // Plus aucune session : la touche Windows revient au PC, et le clavier à la page
    // (le mot de passe maître ne doit pas partir vers une session).
    crate::keyhook::set_target(None);
    crate::kbcapture::reset(&app, None);
    // Les fenêtres détachées se verrouillent aussi.
    let _ = tauri::Emitter::emit(&app, "vault-locked", ());
    Ok(())
}

#[tauri::command]
pub async fn vault_change_password(
    app: AppHandle,
    state: State<'_, AppState>,
    current: String,
    new: String,
) -> Res<()> {
    with_vault(&state, |v| {
        v.change_password(&current, &new).map_err(|e| e.to_string())
    })?;
    // La clé du coffre a changé : l'accès Windows Hello doit être réactivé.
    let _ = std::fs::remove_file(hello_path(&app)?);
    Ok(())
}

fn hello_path(app: &AppHandle) -> Res<PathBuf> {
    Ok(vault_path(app)?.with_file_name("hello.json"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelloStatus {
    available: bool,
    enabled: bool,
    /// Version portable : Windows Hello n'est pas proposé (la clé serait liée au PC
    /// et laisserait une trace dans le profil Windows de chaque PC utilisé).
    portable: bool,
}

#[tauri::command]
pub async fn hello_status(app: AppHandle) -> Res<HelloStatus> {
    let portable = crate::portable::is_portable();
    let enabled = !portable && hello_path(&app)?.is_file();
    let available = !portable
        && tauri::async_runtime::spawn_blocking(hello::available)
            .await
            .unwrap_or(false);
    Ok(HelloStatus { available, enabled, portable })
}

/// Active le déverrouillage par Windows Hello (le coffre doit être ouvert).
#[tauri::command]
pub async fn hello_enable(app: AppHandle, state: State<'_, AppState>) -> Res<()> {
    if crate::portable::is_portable() {
        return Err("Windows Hello n'est pas disponible dans la version portable.".into());
    }
    let key = Zeroizing::new(with_vault(&state, |v| Ok(*v.key()))?);
    let file = tauri::async_runtime::spawn_blocking(move || {
        hello::create()?;
        hello::seal(&key, hello::derive)
    })
    .await
    .map_err(|e| e.to_string())??;
    let path = hello_path(&app)?;
    std::fs::write(&path, serde_json::to_vec_pretty(&file).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn hello_disable(app: AppHandle) -> Res<()> {
    let _ = std::fs::remove_file(hello_path(&app)?);
    // La clé Windows Hello du PC appartient à la version installée : la version
    // portable n'y touche pas.
    if !crate::portable::is_portable() {
        let _ = tauri::async_runtime::spawn_blocking(hello::delete).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn vault_unlock_hello(app: AppHandle, state: State<'_, AppState>) -> Res<()> {
    if crate::portable::is_portable() {
        return Err("Windows Hello n'est pas disponible dans la version portable.".into());
    }
    let raw = std::fs::read(hello_path(&app)?)
        .map_err(|_| "Windows Hello n'est pas activé pour ce coffre.".to_string())?;
    let file: hello::HelloFile = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    let key = tauri::async_runtime::spawn_blocking(move || hello::open(&file, hello::derive))
        .await
        .map_err(|e| e.to_string())??;
    let mut vault = Vault::unlock_with_key(&vault_path(&app)?, key).map_err(|e| match e {
        crate::vault::VaultError::WrongPassword => {
            "Windows Hello : la clé ne correspond plus, saisissez le mot de passe maître.".to_string()
        }
        e => e.to_string(),
    })?;
    seed_snippets(&mut vault);
    *state.vault.lock().map_err(|e| e.to_string())? = Some(vault);
    Ok(())
}

#[tauri::command]
pub fn list_connections(state: State<AppState>) -> Res<Vec<FolderView>> {
    with_vault(&state, |v| Ok(v.data.view()))
}

#[tauri::command]
pub fn save_connection(state: State<AppState>, input: ConnectionInput) -> Res<ConnectionView> {
    with_vault(&state, |v| {
        let view = v.data.upsert_connection(input)?;
        save(v)?;
        Ok(view)
    })
}

#[tauri::command]
pub fn set_favorite(state: State<AppState>, id: String, favorite: bool) -> Res<()> {
    with_vault(&state, |v| {
        let c = v.data.folders.iter_mut().flat_map(|f| f.connections.iter_mut()).find(|c| c.id == id).ok_or("Connexion introuvable.")?;
        c.favorite = favorite;
        save(v)
    })
}

/// Déplace une connexion (glisser-déposer dans l'arbre) : vers un dossier, avant une autre connexion ou à la fin.
#[tauri::command]
pub fn move_connection(state: State<AppState>, id: String, folder_id: String, before_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        if !v.data.folders.iter().any(|f| f.id == folder_id) {
            return Err("Dossier introuvable.".into());
        }
        let mut moved = None;
        for f in &mut v.data.folders {
            if let Some(i) = f.connections.iter().position(|c| c.id == id) {
                moved = Some(f.connections.remove(i));
            }
        }
        let conn = moved.ok_or("Connexion introuvable.")?;
        let list = &mut v.data.folders.iter_mut().find(|f| f.id == folder_id).unwrap().connections;
        let at = before_id.and_then(|b| list.iter().position(|c| c.id == b)).unwrap_or(list.len());
        list.insert(at, conn);
        save(v)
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

/// Supprime plusieurs connexions d'un coup (sélection multiple dans l'arbre).
#[tauri::command]
pub fn delete_connections(state: State<AppState>, ids: Vec<String>) -> Res<()> {
    with_vault(&state, |v| {
        let ids: std::collections::HashSet<String> = ids.into_iter().collect();
        for f in &mut v.data.folders {
            f.connections.retain(|c| !ids.contains(&c.id));
        }
        save(v)
    })
}

/// Crée ou modifie un dossier. `parent_id` place le dossier dans un autre
/// (sous-dossier) ; absent, il est à la racine.
#[tauri::command]
pub fn save_folder(state: State<AppState>, id: Option<String>, name: String, parent_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err("Le nom du dossier est obligatoire.".into());
        }
        if let Some(p) = &parent_id {
            if !v.data.folders.iter().any(|f| &f.id == p) {
                return Err("Dossier parent introuvable.".into());
            }
            // Un dossier déplacé emporte ses sous-dossiers : compter toute sa hauteur.
            let height = id.as_deref().map_or(1, |id| v.data.subtree_height(id));
            if v.data.folder_depth(p) + height > crate::model::FOLDER_MAX_DEPTH {
                return Err(format!("Au plus {} niveaux de dossiers.", crate::model::FOLDER_MAX_DEPTH));
            }
            if id.as_ref().is_some_and(|id| v.data.is_within(p, id)) {
                return Err("Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.".into());
            }
        }
        match id.and_then(|id| v.data.folders.iter_mut().find(|f| f.id == id)) {
            Some(f) => {
                f.name = name;
                f.parent_id = parent_id;
            }
            None => v.data.folders.push(Folder {
                id: new_id(),
                name,
                parent_id,
                connections: vec![],
            }),
        }
        save(v)
    })
}

/// Déplace un dossier (glisser-déposer) : dans `parent_id` (racine si absent),
/// juste avant le dossier `before_id` s'il est donné, sinon à la fin.
#[tauri::command]
pub fn move_folder(state: State<AppState>, id: String, parent_id: Option<String>, before_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        v.data.move_folder(&id, parent_id, before_id.as_deref())?;
        save(v)
    })
}

#[tauri::command]
pub fn delete_folder(state: State<AppState>, id: String) -> Res<()> {
    with_vault(&state, |v| {
        let has_children = v.data.folders.iter().any(|f| f.parent_id.as_deref() == Some(id.as_str()));
        if has_children || v.data.folders.iter().any(|f| f.id == id && !f.connections.is_empty()) {
            return Err("Videz le dossier (connexions et sous-dossiers) avant de le supprimer.".into());
        }
        v.data.folders.retain(|f| f.id != id);
        save(v)
    })
}

fn format_of(path: &str) -> Res<Format> {
    Format::from_path(path).ok_or_else(|| {
        "Format non pris en charge : utilisez un fichier .json, .csv, .xml (mRemoteNG) ou .rdg (RDCMan).".into()
    })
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
pub fn import_vault(
    state: State<AppState>,
    path: String,
    source_password: Option<String>,
) -> Res<ImportReport> {
    let format = format_of(&path)?;
    // Un fichier de connexions pèse quelques Mo au plus : au-delà, il est suspect.
    const MAX_IMPORT_BYTES: u64 = 50 * 1024 * 1024;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_IMPORT_BYTES {
        return Err("Fichier refusé : plus de 50 Mo.".into());
    }
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    with_vault(&state, |v| {
        let report = transfer::import(&mut v.data, format, &content, source_password.as_deref())?;
        save(v)?;
        Ok(report)
    })
}

/// Copie de la connexion demandée, prise dans le coffre déverrouillé.
fn connection(state: &State<AppState>, id: &str) -> Res<(Connection, Option<String>)> {
    with_vault(state, |v| {
        let c = v
            .data
            .resolved(v.data.find(id).ok_or("Connexion introuvable.")?);
        let fp = v.data.known_hosts.get(&host_key(&c.host, c.port)).cloned();
        Ok((c, fp))
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ssh_open(
    state: State<'_, AppState>,
    connection_id: String,
    cols: u32,
    rows: u32,
    keepalive_secs: Option<u64>,
    timeout_secs: Option<u64>,
    use_agent: Option<bool>,
    on_event: Channel<ssh::SshEvent>,
) -> Res<SshOpened> {
    let (c, known_fingerprint) = connection(&state, &connection_id)?;
    if c.protocol != Protocol::Ssh {
        return Err("Cette connexion n'est pas une connexion SSH.".into());
    }
    let username = c
        .username
        .clone()
        .ok_or("Indiquez un nom d'utilisateur dans la fiche de la connexion.")?;
    let target = ssh::SshTarget {
        host: c.host.clone(),
        port: c.port,
        username,
        password: c.password.clone(),
        private_key: c.private_key.clone(),
        known_fingerprint: known_fingerprint.clone(),
        keepalive_secs: keepalive_secs.unwrap_or(30),
        timeout_secs: timeout_secs.unwrap_or(15),
        use_agent: use_agent.unwrap_or(true),
    };
    // Bastion éventuel : ses propres identifiants et sa propre empreinte.
    let jump = match &c.jump_id {
        None => None,
        Some(id) => {
            let (j, j_fp) = connection(&state, id).map_err(|_| "Bastion introuvable : modifiez la fiche de la connexion.".to_string())?;
            Some((
                ssh::SshTarget {
                    username: j.username.clone().ok_or("Bastion : indiquez un nom d'utilisateur dans sa fiche.")?,
                    host: j.host.clone(),
                    port: j.port,
                    password: j.password.clone(),
                    private_key: j.private_key.clone(),
                    known_fingerprint: j_fp,
                    keepalive_secs: keepalive_secs.unwrap_or(30),
                    timeout_secs: timeout_secs.unwrap_or(15),
                    use_agent: use_agent.unwrap_or(true),
                },
                host_key(&j.host, j.port),
            ))
        }
    };
    let (jump_target, jump_key) = match jump {
        Some((t, k)) => (Some(t), Some(k)),
        None => (None, None),
    };
    let jump_known = jump_target.as_ref().is_some_and(|t| t.known_fingerprint.is_some());
    let connected = match ssh::connect(target, jump_target, cols, rows, on_event).await {
        Ok(c) => c,
        Err(e) => {
            let msg = e.to_string();
            log_event(&state, &c, LogEvent::Failed, Some(msg.clone()));
            return Err(msg);
        }
    };
    if known_fingerprint.is_none() && !connected.fingerprint.is_empty() {
        // Première connexion : on mémorise l'empreinte du serveur.
        with_vault(&state, |v| {
            v.data
                .known_hosts
                .insert(host_key(&c.host, c.port), connected.fingerprint.clone());
            save(v)
        })?;
    }
    if let (false, Some(key), Some(fp)) = (jump_known, jump_key, connected.jump_fingerprint.clone()) {
        with_vault(&state, |v| {
            v.data.known_hosts.insert(key, fp);
            save(v)
        })?;
    }
    let (tunnels, tasks) = tunnel::start(connected.handle.clone(), &c.tunnels).await;
    let session_id = new_id();
    state.ssh_sessions.lock().map_err(|e| e.to_string())?.insert(
        session_id.clone(),
        SshSession {
            input: connected.input,
            handle: connected.handle,
            tunnels: tasks,
            conn: without_secrets(&c),
            _jump: connected.jump,
        },
    );
    let detail = (!c.tunnels.is_empty()).then(|| format!("{} tunnel(s)", c.tunnels.len()));
    log_event(&state, &c, LogEvent::Opened, detail);
    Ok(SshOpened { session_id, tunnels })
}

fn ssh_send(state: &State<AppState>, session_id: &str, input: ssh::SshInput) -> Res<()> {
    let sessions = state.ssh_sessions.lock().map_err(|e| e.to_string())?;
    let tx = match sessions.get(session_id) {
        Some(s) => s.input.clone(),
        None => state.term_sessions.lock().map_err(|e| e.to_string())?.get(session_id).map(|t| t.0.clone()).ok_or("Session fermée.")?,
    };
    tx.send(input).map_err(|_| "Session fermée.".to_string())
}

#[tauri::command]
pub fn ssh_write(state: State<AppState>, session_id: String, data: String) -> Res<()> {
    ssh_send(&state, &session_id, ssh::SshInput::Data(data.into_bytes()))
}

#[tauri::command]
pub fn ssh_resize(state: State<AppState>, session_id: String, cols: u32, rows: u32) -> Res<()> {
    ssh_send(&state, &session_id, ssh::SshInput::Resize(cols, rows))
}

#[tauri::command]
pub async fn ssh_close(state: State<'_, AppState>, session_id: String) -> Res<()> {
    let removed = state
        .ssh_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&session_id);
    if let Some(s) = removed {
        let _ = s.input.send(ssh::SshInput::Close);
        log_event(&state, &s.conn, LogEvent::Closed, None);
    }
    let term = state.term_sessions.lock().map_err(|e| e.to_string())?.remove(&session_id);
    if let Some((tx, conn)) = term {
        let _ = tx.send(ssh::SshInput::Close);
        log_event(&state, &conn, LogEvent::Closed, None);
    }
    state.sftp_sessions.lock().await.remove(&session_id);
    Ok(())
}

/// Session SFTP associée à une session SSH (ouverte à la demande).
async fn sftp_of(
    state: &State<'_, AppState>,
    session_id: &str,
) -> Res<std::sync::Arc<russh_sftp::client::SftpSession>> {
    if let Some(s) = state.sftp_sessions.lock().await.get(session_id) {
        return Ok(s.clone());
    }
    let handle = state
        .ssh_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .get(session_id)
        .map(|s| s.handle.clone())
        .ok_or("Session SSH fermée.")?;
    let sftp = std::sync::Arc::new(sftp::open(&handle).await?);
    state
        .sftp_sessions
        .lock()
        .await
        .insert(session_id.to_string(), sftp.clone());
    Ok(sftp)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpListing {
    path: String,
    entries: Vec<sftp::Entry>,
}

#[tauri::command]
pub async fn sftp_list(
    state: State<'_, AppState>,
    session_id: String,
    path: Option<String>,
) -> Res<SftpListing> {
    let s = sftp_of(&state, &session_id).await?;
    let path = match path {
        Some(p) => p,
        None => sftp::home(&s).await?,
    };
    let (path, entries) = sftp::list(&s, &path).await?;
    Ok(SftpListing { path, entries })
}

#[tauri::command]
pub async fn sftp_download(
    state: State<'_, AppState>,
    session_id: String,
    remote: String,
    local: String,
) -> Res<u64> {
    sftp::download(&*sftp_of(&state, &session_id).await?, &remote, &local).await
}

#[tauri::command]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    session_id: String,
    locals: Vec<String>,
    remote_dir: String,
) -> Res<u64> {
    let s = sftp_of(&state, &session_id).await?;
    let mut total = 0;
    for l in &locals {
        total += sftp::upload(&s, l, &remote_dir).await?;
    }
    Ok(total)
}

#[tauri::command]
pub async fn sftp_mkdir(state: State<'_, AppState>, session_id: String, path: String) -> Res<()> {
    sftp_of(&state, &session_id)
        .await?
        .create_dir(path)
        .await
        .map_err(|e| format!("SFTP : {e}"))
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    session_id: String,
    from: String,
    to: String,
) -> Res<()> {
    sftp_of(&state, &session_id)
        .await?
        .rename(from, to)
        .await
        .map_err(|e| format!("SFTP : {e}"))
}

#[tauri::command]
pub async fn sftp_delete(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Res<()> {
    sftp::remove(&*sftp_of(&state, &session_id).await?, &path, is_dir).await
}

#[tauri::command]
pub fn forget_fingerprint(state: State<AppState>, connection_id: String) -> Res<()> {
    with_vault(&state, |v| {
        let c = v
            .data
            .find(&connection_id)
            .ok_or("Connexion introuvable.")?;
        let key = host_key(&c.host, c.port);
        v.data.known_hosts.remove(&key);
        save(v)
    })
}

#[tauri::command]
pub fn rdp_launch(
    state: State<AppState>,
    connection_id: String,
    options: Option<rdp::RdpOptions>,
) -> Res<()> {
    let (c, _) = connection(&state, &connection_id)?;
    if c.protocol != Protocol::Rdp {
        return Err("Cette connexion n'est pas une connexion RDP.".into());
    }
    let result = rdp::launch(rdp::RdpTarget {
        name: c.name.clone(),
        host: c.host.clone(),
        port: c.port,
        username: c.username.clone(),
        password: c.password.clone(),
        options: options.unwrap_or_default(),
    });
    match &result {
        Ok(()) => log_event(&state, &c, LogEvent::Opened, Some("Client Windows".into())),
        Err(e) => log_event(&state, &c, LogEvent::Failed, Some(e.clone())),
    }
    result
}

/// Événements de session RDP intégrée (hors images).
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RdpUiEvent {
    Connected { width: u16, height: u16 },
    /// Le serveur ne suit pas la taille de l'onglet : reconnecter à cette taille.
    ResizeUnsupported { width: u16, height: u16 },
    Closed { reason: Option<String> },
}

/// Session ouverte : l'onglet s'y relie par ws://127.0.0.1:{port}/{token}.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RdpOpened {
    session_id: String,
    port: u16,
    token: String,
}

/// Redirections du client intégré : son activé, lecteurs et imprimante désactivés par défaut.
#[derive(Deserialize)]
pub struct RdpRedirect {
    pub audio: bool,
    pub drives: bool,
    pub printers: bool,
    #[serde(default)]
    pub wallpaper: bool,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn rdp_open(
    app: AppHandle,
    state: State<AppState>,
    connection_id: String,
    width: u16,
    height: u16,
    clipboard: Option<bool>,
    redirect: Option<RdpRedirect>,
    on_event: Channel<RdpUiEvent>,
) -> Res<RdpOpened> {
    let (c, known_fingerprint) = connection(&state, &connection_id)?;
    if c.protocol != Protocol::Rdp {
        return Err("Cette connexion n'est pas une connexion RDP.".into());
    }
    let username = c
        .username
        .clone()
        .ok_or("Indiquez un nom d'utilisateur dans la fiche de la connexion.")?;
    let params = rdp_embedded::RdpParams {
        host: c.host.clone(),
        port: c.port,
        username,
        password: c.password.clone().unwrap_or_default(),
        // Largeur multiple de 4 : certains serveurs l'exigent.
        width: (width.clamp(640, 8192) / 4) * 4,
        height: height.clamp(480, 8192),
        known_fingerprint: known_fingerprint.clone(),
        clipboard: clipboard.unwrap_or(true),
        audio: redirect.as_ref().is_none_or(|r| r.audio),
        drives: redirect.as_ref().is_some_and(|r| r.drives),
        printers: redirect.as_ref().is_some_and(|r| r.printers),
        wallpaper: redirect.as_ref().is_some_and(|r| r.wallpaper),
    };
    let session_id = new_id();
    let (link, port, token) = rdp_embedded::FrameLink::bind()?;
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    state
        .rdp_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .insert(session_id.clone(), tx);
    let key = host_key(&c.host, c.port);
    let sid = session_id.clone();
    let conn = without_secrets(&c);
    let opened = std::sync::atomic::AtomicBool::new(false);
    rdp_embedded::spawn(params, link, rx, move |e| match e {
        rdp_embedded::Event::Connected {
            width,
            height,
            fingerprint,
        } => {
            if known_fingerprint.is_none() {
                // Première connexion : on mémorise l'empreinte du certificat.
                let st = app.state::<AppState>();
                let _ = with_vault(&st, |v| {
                    v.data.known_hosts.insert(key.clone(), fingerprint);
                    save(v)
                });
            }
            opened.store(true, std::sync::atomic::Ordering::Relaxed);
            log_event(&app.state::<AppState>(), &conn, LogEvent::Opened, None);
            let _ = on_event.send(RdpUiEvent::Connected { width, height });
        }
        rdp_embedded::Event::ResizeUnsupported { width, height } => {
            let _ = on_event.send(RdpUiEvent::ResizeUnsupported { width, height });
        }
        rdp_embedded::Event::Closed(reason) => {
            let closed = app.state::<AppState>().rdp_sessions.lock().ok().and_then(|mut s| s.remove(&sid));
            // Session fermée (aussi côté serveur) : le clavier revient à la page.
            if let Some(tx) = closed {
                crate::kbcapture::reset(&app, Some(tx));
            }
            let event = if opened.load(std::sync::atomic::Ordering::Relaxed) {
                LogEvent::Closed
            } else {
                LogEvent::Failed
            };
            log_event(&app.state::<AppState>(), &conn, event, reason.clone());
            let _ = on_event.send(RdpUiEvent::Closed { reason });
        }
    });
    Ok(RdpOpened { session_id, port, token })
}

#[tauri::command]
pub fn rdp_input(
    state: State<AppState>,
    session_id: String,
    ops: Vec<rdp_embedded::InputOp>,
) -> Res<()> {
    let sessions = state.rdp_sessions.lock().map_err(|e| e.to_string())?;
    let s = sessions.get(&session_id).ok_or("Session RDP fermée.")?;
    s.send(rdp_embedded::Command::Input(ops))
        .map_err(|_| "Session RDP fermée.".to_string())
}

#[tauri::command]
pub fn rdp_resize(state: State<AppState>, session_id: String, width: u16, height: u16) -> Res<()> {
    let sessions = state.rdp_sessions.lock().map_err(|e| e.to_string())?;
    let s = sessions.get(&session_id).ok_or("Session RDP fermée.")?;
    s.send(rdp_embedded::Command::Resize(width, height))
        .map_err(|_| "Session RDP fermée.".to_string())
}

/// La session RDP prend ou perd le focus clavier : elle reçoit alors la touche Windows.
#[tauri::command]
pub fn rdp_focus(state: State<AppState>, session_id: String, focused: bool) -> Res<()> {
    let session = state.rdp_sessions.lock().map_err(|e| e.to_string())?.get(&session_id).cloned();
    log::info!(
        "Session RDP {} : touche Windows {}{}",
        if focused { "au premier plan" } else { "en arrière-plan" },
        if focused && session.is_some() { "réservée à la session" } else { "rendue au PC" },
        if focused { String::new() } else { crate::keyhook::focus_report() }
    );
    match (focused, session) {
        (true, Some(tx)) => crate::keyhook::set_target(Some(tx)),
        // Une session qui perd le focus ne retire la touche Windows qu'à elle-même.
        (false, Some(tx)) => crate::keyhook::release(&tx),
        _ => crate::keyhook::set_target(None),
    }
    Ok(())
}

/// Clic dans une session RDP : une fenêtre native prend le clavier (Windows seulement,
/// voir kbcapture.rs). Renvoie `false` ailleurs : la page garde alors le clavier.
#[tauri::command]
pub fn rdp_capture_keyboard(app: AppHandle, window: tauri::Window, state: State<AppState>, session_id: String) -> Res<bool> {
    #[cfg(windows)]
    {
        let tx = state
            .rdp_sessions
            .lock()
            .map_err(|e| e.to_string())?
            .get(&session_id)
            .cloned()
            .ok_or("Session RDP fermée.")?;
        let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        window
            .run_on_main_thread(move || crate::kbcapture::capture(app, parent, tx))
            .map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window, state, session_id);
        Ok(false)
    }
}

/// La page voit la touche Windows dans une session RDP : empêche le menu Démarrer du PC.
#[tauri::command]
pub fn rdp_win_mask() {
    crate::keyhook::mask_start_menu();
}

#[tauri::command]
pub fn rdp_close(app: AppHandle, state: State<AppState>, session_id: String) -> Res<()> {
    if let Some(s) = state
        .rdp_sessions
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&session_id)
    {
        let _ = s.send(rdp_embedded::Command::Close);
        crate::kbcapture::reset(&app, Some(s));
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VncBridge {
    url: String,
}

#[tauri::command]
pub async fn vnc_open(state: State<'_, AppState>, connection_id: String) -> Res<VncBridge> {
    let (c, _) = connection(&state, &connection_id)?;
    if c.protocol != Protocol::Vnc {
        return Err("Cette connexion n'est pas une connexion VNC.".into());
    }
    let bridge = match vnc::start(c.host.clone(), c.port, c.password.clone()).await {
        Ok(b) => b,
        Err(e) => {
            log_event(&state, &c, LogEvent::Failed, Some(e.clone()));
            return Err(e);
        }
    };
    log_event(&state, &c, LogEvent::Opened, None);
    Ok(VncBridge {
        url: format!("ws://127.0.0.1:{}/{}", bridge.port, bridge.token),
    })
}

#[tauri::command]
pub fn list_snippets(state: State<AppState>) -> Res<Vec<Snippet>> {
    with_vault(&state, |v| Ok(v.data.snippets_view()))
}

#[tauri::command]
pub fn list_snippet_folders(state: State<AppState>) -> Res<Vec<SnippetFolder>> {
    with_vault(&state, |v| Ok(v.data.snippet_folders_view()))
}

/// Crée ou modifie un snippet, dans `folder_id` (absent : sans dossier).
#[tauri::command]
pub fn save_snippet(state: State<AppState>, id: Option<String>, name: String, command: String, folder_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        v.data.save_snippet(id, &name, command, folder_id)?;
        save(v)
    })
}

#[tauri::command]
pub fn delete_snippet(state: State<AppState>, id: String) -> Res<()> {
    with_vault(&state, |v| {
        v.data.snippets.retain(|s| s.id != id);
        save(v)
    })
}

/// Supprime plusieurs snippets d'un coup (sélection multiple).
#[tauri::command]
pub fn delete_snippets(state: State<AppState>, ids: Vec<String>) -> Res<()> {
    with_vault(&state, |v| {
        let ids: std::collections::HashSet<String> = ids.into_iter().collect();
        v.data.snippets.retain(|s| !ids.contains(&s.id));
        save(v)
    })
}

/// Déplace des snippets (glisser-déposer, « Déplacer vers ») vers un dossier, avant un autre snippet ou à la fin.
#[tauri::command]
pub fn move_snippets(state: State<AppState>, ids: Vec<String>, folder_id: Option<String>, before_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        v.data.move_snippets(&ids, folder_id, before_id.as_deref())?;
        save(v)
    })
}

/// Crée un dossier de snippets dans `parent_id` (racine si absent) ou en renomme un ; renvoie son identifiant.
#[tauri::command]
pub fn save_snippet_folder(state: State<AppState>, id: Option<String>, name: String, parent_id: Option<String>) -> Res<String> {
    with_vault(&state, |v| {
        let id = v.data.save_snippet_folder(id, &name, parent_id)?;
        save(v)?;
        Ok(id)
    })
}

/// Range un dossier de snippets dans `parent_id` (racine si absent), avant `before_id` ou à la fin.
#[tauri::command]
pub fn move_snippet_folder(state: State<AppState>, id: String, parent_id: Option<String>, before_id: Option<String>) -> Res<()> {
    with_vault(&state, |v| {
        v.data.move_snippet_folder(&id, parent_id, before_id.as_deref())?;
        save(v)
    })
}

/// Supprime un dossier de snippets, avec ses commandes ou en les gardant sans dossier.
#[tauri::command]
pub fn delete_snippet_folder(state: State<AppState>, id: String, with_snippets: bool) -> Res<()> {
    with_vault(&state, |v| {
        v.data.delete_snippet_folder(&id, with_snippets)?;
        save(v)
    })
}

/// Disponibilité des connexions : temps d'ouverture d'une connexion TCP (ms), ou `None`.
#[tauri::command]
pub async fn check_hosts(state: State<'_, AppState>) -> Res<HashMap<String, Option<u32>>> {
    let targets: Vec<(String, String, u16)> = with_vault(&state, |v| {
        Ok(v.data.folders.iter().flat_map(|f| f.connections.iter()).filter(|c| c.protocol != Protocol::Serial).map(|c| {
            // Console web : l'hôte peut être une adresse complète.
            let web = (c.protocol == Protocol::Web).then(|| crate::web::url_of(c).ok()).flatten();
            match web.as_ref().and_then(|u| Some((u.host_str()?.trim_matches(['[', ']']).to_string(), u.port_or_known_default()?))) {
                Some((h, p)) => (c.id.clone(), h, p),
                None => (c.id.clone(), c.host.clone(), c.port),
            }
        }).collect())
    })?;
    let checks = targets.into_iter().map(|(id, host, port)| async move {
        let start = std::time::Instant::now();
        let ok = tokio::time::timeout(std::time::Duration::from_secs(3), tokio::net::TcpStream::connect((host.as_str(), port))).await;
        let ms = matches!(ok, Ok(Ok(_))).then(|| start.elapsed().as_millis().min(u128::from(u32::MAX)) as u32);
        (id, ms)
    });
    Ok(futures_util::future::join_all(checks).await.into_iter().collect())
}

#[tauri::command]
pub fn list_credentials(state: State<AppState>) -> Res<Vec<CredentialView>> {
    with_vault(&state, |v| Ok(v.data.credentials_view()))
}

#[tauri::command]
pub fn save_credential(state: State<AppState>, input: CredentialInput) -> Res<()> {
    with_vault(&state, |v| {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err("Donnez un nom à ces identifiants.".into());
        }
        let update = |old: Option<String>, new: Option<String>| match new {
            None => old,
            Some(p) if p.trim().is_empty() => None,
            Some(p) => Some(p),
        };
        match input
            .id
            .as_ref()
            .and_then(|id| v.data.credentials.iter_mut().find(|k| &k.id == id))
        {
            Some(k) => {
                k.name = name;
                k.username = non_empty(input.username);
                k.password = update(k.password.take(), input.password);
                k.private_key = update(k.private_key.take(), input.private_key);
            }
            None => v.data.credentials.push(Credential {
                id: new_id(),
                name,
                username: non_empty(input.username),
                password: update(None, input.password),
                private_key: update(None, input.private_key),
            }),
        }
        save(v)
    })
}

#[tauri::command]
pub fn delete_credential(state: State<AppState>, id: String) -> Res<()> {
    with_vault(&state, |v| {
        // Les connexions qui l'utilisaient récupèrent une copie de l'utilisateur.
        let cred = v.data.credentials.iter().find(|k| k.id == id).cloned();
        for c in v
            .data
            .folders
            .iter_mut()
            .flat_map(|f| f.connections.iter_mut())
        {
            if c.credential_id.as_ref() == Some(&id) {
                c.credential_id = None;
                c.username = cred.as_ref().and_then(|k| k.username.clone());
            }
        }
        v.data.credentials.retain(|k| k.id != id);
        save(v)
    })
}

#[tauri::command]
pub fn list_history(state: State<AppState>) -> Res<Vec<LogEntry>> {
    with_vault(&state, |v| Ok(v.data.history.iter().rev().cloned().collect()))
}

#[tauri::command]
pub fn clear_history(state: State<AppState>) -> Res<()> {
    with_vault(&state, |v| {
        v.data.history.clear();
        save(v)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedKeyView {
    private_key: String,
    public_key: String,
    fingerprint: String,
}

/// Génère une clé SSH Ed25519. La clé privée n'est enregistrée que dans le
/// coffre chiffré, quand la fiche de connexion est sauvegardée.
#[tauri::command]
pub fn ssh_generate_key(state: State<'_, AppState>, comment: Option<String>) -> Res<GeneratedKeyView> {
    with_vault(&state, |_| Ok(()))?; // coffre déverrouillé obligatoire
    let k = ssh::generate_key(comment.as_deref().unwrap_or("loggedin"))?;
    Ok(GeneratedKeyView { private_key: k.private_key.to_string(), public_key: k.public_key, fingerprint: k.fingerprint })
}

/// Clé publique d'une connexion (à copier dans authorized_keys).
#[tauri::command]
pub fn ssh_public_key(state: State<'_, AppState>, connection_id: String) -> Res<String> {
    let (c, _) = connection(&state, &connection_id)?;
    let pem = c.private_key.as_deref().filter(|k| !k.trim().is_empty()).ok_or("Aucune clé privée enregistrée.")?;
    ssh::public_key_of(pem, c.password.as_deref())
}

/// Scan TCP d'une plage (ports d'administration seulement, 1024 adresses au plus).
#[tauri::command]
pub async fn discover_scan(state: State<'_, AppState>, range: String, ports: Vec<u16>) -> Res<Vec<crate::discover::Found>> {
    with_vault(&state, |_| Ok(()))?;
    let hosts = crate::discover::parse_range(&range)?;
    Ok(crate::discover::scan(hosts, ports, std::time::Duration::from_millis(700)).await)
}

/// Ordinateurs de l'annuaire Active Directory (compte Windows courant).
#[tauri::command]
pub async fn discover_ad(state: State<'_, AppState>, base: Option<String>) -> Res<Vec<crate::discover::Found>> {
    with_vault(&state, |_| Ok(()))?;
    tauri::async_runtime::spawn_blocking(move || crate::discover::ad_computers(base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Réveille la machine d'une connexion (Wake-on-LAN).
#[tauri::command]
pub fn wake_on_lan(state: State<'_, AppState>, connection_id: String) -> Res<()> {
    let (c, _) = connection(&state, &connection_id)?;
    let mac = c.mac.as_deref().ok_or("Indiquez l'adresse MAC dans la fiche de la connexion.")?;
    crate::wol::wake(mac, &c.host)
}

/// Ouvre une connexion dans une nouvelle fenêtre (onglet détaché).
#[tauri::command]
pub async fn detach_tab(app: AppHandle, state: State<'_, AppState>, connection_id: String) -> Res<()> {
    let (c, _) = connection(&state, &connection_id)?;
    // L'identifiant part dans l'URL : uniquement lettres, chiffres et tirets.
    if !connection_id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-') {
        return Err("Identifiant de connexion invalide.".into());
    }
    let label = format!("tab-{}", uuid::Uuid::new_v4().simple());
    let url = tauri::WebviewUrl::App(format!("index.html?detached={connection_id}").into());
    tauri::WebviewWindowBuilder::new(&app, label, url)
        .title(format!("{} · LoggedIn", c.name))
        .inner_size(1100.0, 720.0)
        .min_inner_size(640.0, 400.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Ouvre la console web d'une connexion dans une vue posée sur l'onglet
/// (coordonnées logiques fournies par l'interface). Renvoie l'étiquette de la vue.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn web_open(window: tauri::Window, state: State<'_, AppState>, connection_id: String, x: f64, y: f64, width: f64, height: f64) -> Res<String> {
    let (c, _) = connection(&state, &connection_id)?;
    if c.protocol != Protocol::Web {
        return Err("Cette connexion n'est pas une console web.".into());
    }
    let url = crate::web::url_of(&c)?;
    log_event(&state, &c, crate::model::LogEvent::Opened, None);
    let label = format!("webc-{}", uuid::Uuid::new_v4().simple());
    window
        .add_child(
            tauri::webview::WebviewBuilder::new(&label, tauri::WebviewUrl::External(url)),
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(width.max(1.0), height.max(1.0)),
        )
        .map_err(|e| e.to_string())?;
    Ok(label)
}

fn web_view(app: &AppHandle, label: &str) -> Res<tauri::Webview> {
    if !label.starts_with("webc-") {
        return Err("Vue web inconnue.".into());
    }
    app.get_webview(label).ok_or_else(|| "Vue web fermée.".into())
}

/// Place, affiche ou masque une console web.
#[tauri::command]
pub fn web_bounds(app: AppHandle, label: String, x: f64, y: f64, width: f64, height: f64, visible: bool) -> Res<()> {
    let w = web_view(&app, &label)?;
    if !visible {
        return w.hide().map_err(|e| e.to_string());
    }
    w.set_position(tauri::LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    w.set_size(tauri::LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
    w.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn web_reload(app: AppHandle, label: String) -> Res<()> {
    web_view(&app, &label)?.reload().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn web_close(app: AppHandle, label: String) -> Res<()> {
    match web_view(&app, &label) {
        Ok(w) => w.close().map_err(|e| e.to_string()),
        Err(_) => Ok(()),
    }
}

/// Copie l'identifiant ou le mot de passe d'une connexion dans le
/// presse-papiers, sans passer par l'interface. Le mot de passe est effacé
/// du presse-papiers après 30 secondes s'il y est encore.
#[tauri::command]
pub fn copy_secret(state: State<'_, AppState>, connection_id: String, what: String) -> Res<()> {
    let (c, _) = connection(&state, &connection_id)?;
    let (value, clear) = match what.as_str() {
        "username" => (c.username.clone().ok_or("Aucun nom d'utilisateur.")?, false),
        "password" => (c.password.clone().filter(|p| !p.is_empty()).ok_or("Aucun mot de passe enregistré.")?, true),
        _ => return Err("Valeur inconnue.".into()),
    };
    let value = Zeroizing::new(value);
    let mut board = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    // Sous Windows, le mot de passe est exclu de l'historique (Win+V) et de la
    // synchronisation cloud du presse-papiers : l'effacer après 30 s ne suffirait pas.
    #[cfg(windows)]
    {
        use arboard::SetExtWindows;
        let set = board.set();
        let set = if clear { set.exclude_from_monitoring() } else { set };
        set.text(value.as_str()).map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    board.set_text(value.as_str()).map_err(|e| e.to_string())?;
    if clear {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(30));
            if let Ok(mut b) = arboard::Clipboard::new()
                && b.get_text().is_ok_and(|t| Zeroizing::new(t).as_str() == value.as_str())
            {
                let _ = b.clear();
            }
        });
    }
    Ok(())
}

/// Ouvre un terminal Telnet ou série. Les saisies passent ensuite par
/// `ssh_write`, `ssh_resize` et `ssh_close`.
#[tauri::command]
pub async fn term_open(state: State<'_, AppState>, connection_id: String, cols: u32, rows: u32, timeout_secs: Option<u64>, on_event: Channel<ssh::SshEvent>) -> Res<String> {
    let (c, _) = connection(&state, &connection_id)?;
    let tx = match c.protocol {
        Protocol::Telnet => {
            let timeout = std::time::Duration::from_secs(timeout_secs.unwrap_or(15));
            crate::term::telnet(&c.host, c.port, cols, rows, timeout, on_event.clone()).await
        }
        Protocol::Serial => crate::term::serial(c.host.trim(), c.baud.unwrap_or(9600), on_event.clone()),
        _ => Err("Cette connexion n'est ni Telnet ni série.".into()),
    };
    let tx = match tx {
        Ok(tx) => tx,
        Err(e) => {
            log_event(&state, &c, LogEvent::Failed, Some(e.clone()));
            return Err(e);
        }
    };
    let id = new_id();
    let conn = without_secrets(&c);
    log_event(&state, &conn, LogEvent::Opened, None);
    state.term_sessions.lock().map_err(|e| e.to_string())?.insert(id.clone(), (tx, conn));
    Ok(id)
}

/// Ports série disponibles (COM3, /dev/ttyUSB0…).
#[tauri::command]
pub fn serial_ports() -> Vec<String> {
    crate::term::serial_ports()
}
