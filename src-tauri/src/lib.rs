mod commands;
mod discover;
mod hello;
mod kbcapture;
mod keyhook;
mod model;
mod mremoteng;
mod portable;
mod rdcman;
mod rdp;
mod rdp_embedded;
mod screenshot;
mod sftp;
mod ssh;
mod transfer;
mod term;
mod tunnel;
mod vault;
mod vnc;
mod web;
mod wol;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    // Sans WebView2 (fourni par l'installeur, absent de certains PC pour la version
    // portable), l'interface ne peut pas s'ouvrir : message clair au lieu d'un plantage.
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        portable::fatal(portable::WEBVIEW2_MISSING);
    }
    // Version portable : toutes les données dans le dossier LoggedIn-data à côté de l'exe
    // (coffre, réglages et cache de l'interface, journal), rien dans %APPDATA%.
    if let Some(root) = portable::root() {
        if let Err(e) = portable::check_writable(root) {
            portable::fatal(&portable::not_writable(root, &e));
        }
        context.config_mut().app.app_directories_override =
            Some(tauri::utils::config::AppDirectoriesOverride::Root(root.to_path_buf()));
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(commands::AppState::default())
        .setup(|app| {
            // Journal technique dans %LOCALAPPDATA%\<app>\logs, ou LoggedIn-data\logs en version
            // portable (aucun secret n'y est écrit),
            // pour diagnostiquer une connexion ou un presse-papiers qui ne marche pas.
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Warn)
                    .level_for("loggedin_lib", log::LevelFilter::Info)
                    .max_file_size(1_000_000)
                    .build(),
            )?;
            Ok(())
        })
        // La vue principale suit la taille de sa fenêtre : avec les vues enfants (consoles web),
        // Windows peut la laisser à l'ancienne taille après un déplacement entre deux écrans
        // ou une mise en plein écran, et le bas de l'interface passe sous la barre des tâches.
        .on_window_event(|window, event| {
            use tauri::Manager;
            let size = match event {
                tauri::WindowEvent::Resized(size) => *size,
                tauri::WindowEvent::ScaleFactorChanged { new_inner_size, .. } => *new_inner_size,
                _ => return,
            };
            if size.width == 0 || size.height == 0 {
                return; // fenêtre réduite
            }
            if let Some(view) = window.app_handle().get_webview(window.label()) {
                let _ = view.set_position(tauri::PhysicalPosition::new(0, 0));
                let _ = view.set_size(size);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::open_releases_page,
            commands::screenshot_save,
            commands::vault_status,
            commands::vault_create,
            commands::vault_password_is_common,
            commands::vault_unlock,
            commands::vault_lock,
            commands::vault_change_password,
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::delete_connections,
            commands::set_favorite,
            commands::move_connection,
            commands::save_folder,
            commands::delete_folder,
            commands::move_folder,
            commands::export_vault,
            commands::import_vault,
            commands::ssh_open,
            commands::ssh_generate_key,
            commands::discover_scan,
            commands::wake_on_lan,
            commands::detach_tab,
            commands::web_open,
            commands::web_bounds,
            commands::web_reload,
            commands::web_close,
            commands::copy_secret,
            commands::term_open,
            commands::serial_ports,
            commands::discover_ad,
            commands::ssh_public_key,
            commands::ssh_write,
            commands::ssh_resize,
            commands::ssh_close,
            commands::forget_fingerprint,
            commands::rdp_launch,
            commands::rdp_open,
            commands::rdp_input,
            commands::rdp_resize,
            commands::rdp_focus,
            commands::rdp_win_mask,
            commands::rdp_capture_keyboard,
            commands::rdp_close,
            commands::vnc_open,
            commands::list_credentials,
            commands::list_snippets,
            commands::list_snippet_folders,
            commands::list_history,
            commands::hello_status,
            commands::hello_enable,
            commands::hello_disable,
            commands::vault_unlock_hello,
            commands::clear_history,
            commands::save_snippet,
            commands::delete_snippet,
            commands::delete_snippets,
            commands::move_snippets,
            commands::save_snippet_folder,
            commands::move_snippet_folder,
            commands::delete_snippet_folder,
            commands::check_hosts,
            commands::sftp_list,
            commands::sftp_download,
            commands::sftp_upload,
            commands::sftp_mkdir,
            commands::sftp_rename,
            commands::sftp_delete,
            commands::save_credential,
            commands::delete_credential,
        ])
        .run(context)
        .expect("erreur au démarrage de LoggedIn");
}
