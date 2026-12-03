pub mod agy;
pub mod commands;
pub mod core;
pub mod error;
pub mod storage;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let db_path = app_data_dir.join("app.db");
            let store = storage::AppStore::open(&db_path)?;
            app.manage(store);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::check_agy_health])
        .run(tauri::generate_context!())
        .expect("error while running Gemini Code");
}
