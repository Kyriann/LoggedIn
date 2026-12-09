mod commands;
mod discover;
mod hello;
mod keyhook;
mod model;
mod mremoteng;
mod rdp;
mod rdp_embedded;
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
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(commands::AppState::default())
        .setup(|app| {
            // Journal technique dans %LOCALAPPDATA%\<app>\logs (aucun secret n'y est écrit),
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
        .invoke_handler(tauri::generate_handler![
            commands::vault_status,
            commands::vault_create,
            commands::vault_unlock,
            commands::vault_lock,
            commands::vault_change_password,
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::set_favorite,
            commands::move_connection,
            commands::save_folder,
            commands::delete_folder,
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
            commands::rdp_close,
            commands::vnc_open,
            commands::list_credentials,
            commands::list_snippets,
            commands::list_history,
            commands::hello_status,
            commands::hello_enable,
            commands::hello_disable,
            commands::vault_unlock_hello,
            commands::clear_history,
            commands::save_snippet,
            commands::delete_snippet,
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
        .run(tauri::generate_context!())
        .expect("erreur au démarrage de LoggedIn");
}
