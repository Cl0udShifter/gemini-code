pub mod agy;
pub mod commands;
pub mod core;
pub mod customizations;
pub mod error;
pub mod media;
pub mod mentions;
pub mod notifications;
pub mod permissions_config;
pub mod storage;
pub mod workspace_files;

use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, RunEvent};

use crate::agy::session_manager::{EventSink, SessionManager};
use crate::core::{
    build_desktop_notification, CoreEvent, EVENT_AVAILABLE_COMMANDS, EVENT_CONTEXT_UPDATE,
    EVENT_ELICITATION_REQUEST, EVENT_FILES_CHANGED, EVENT_PERMISSION_REQUEST, EVENT_SESSION_ERROR,
    EVENT_SESSION_HISTORY, EVENT_SESSION_STATE, EVENT_SESSION_TITLE_UPDATED, EVENT_STDERR_LINE,
    EVENT_TEXT_DELTA, EVENT_TOOL_UPDATE, EVENT_TURN_COMPLETE, EVENT_USAGE_UPDATE,
};
use crate::storage::AppStore;

struct TauriEventSink {
    app: AppHandle,
    store: Arc<AppStore>,
}

impl TauriEventSink {
    fn is_main_window_in_background(&self) -> bool {
        let Some(win) = self.app.get_webview_window("main") else {
            return true;
        };
        let minimized = win.is_minimized().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(true);
        let visible = win.is_visible().unwrap_or(true);
        minimized || !focused || !visible
    }

    fn maybe_notify(&self, event: &CoreEvent) {
        if !matches!(
            event,
            CoreEvent::PermissionRequest(_)
                | CoreEvent::ElicitationRequest(_)
                | CoreEvent::TurnComplete(_)
        ) {
            return;
        }
        let prefs = self.store.get_notification_preferences().unwrap_or_default();
        if let Some(notif) =
            build_desktop_notification(event, &prefs, self.is_main_window_in_background())
        {
            let _ = notifications::send_desktop_notification(&self.app, &notif.title, &notif.body);
        }
    }
}

impl EventSink for TauriEventSink {
    fn emit(&self, event: CoreEvent) {
        self.maybe_notify(&event);
        match event {
            CoreEvent::SessionState(p) => {
                let _ = self.app.emit(EVENT_SESSION_STATE, p);
            }
            CoreEvent::TextDelta(p) => {
                let _ = self.app.emit(EVENT_TEXT_DELTA, p);
            }
            CoreEvent::ToolUpdate(p) => {
                let _ = self.app.emit(EVENT_TOOL_UPDATE, p);
            }
            CoreEvent::PermissionRequest(p) => {
                let _ = self.app.emit(EVENT_PERMISSION_REQUEST, p);
            }
            CoreEvent::UsageUpdate(p) => {
                let _ = self.app.emit(EVENT_USAGE_UPDATE, p);
            }
            CoreEvent::TurnComplete(p) => {
                let _ = self.app.emit(EVENT_TURN_COMPLETE, p);
            }
            CoreEvent::StderrLine(p) => {
                let _ = self.app.emit(EVENT_STDERR_LINE, p);
            }
            CoreEvent::SessionError(p) => {
                let _ = self.app.emit(EVENT_SESSION_ERROR, p);
            }
            CoreEvent::ContextUpdate(p) => {
                let _ = self.app.emit(EVENT_CONTEXT_UPDATE, p);
            }
            CoreEvent::SessionHistory(p) => {
                let _ = self.app.emit(EVENT_SESSION_HISTORY, p);
            }
            CoreEvent::SessionTitleUpdated(p) => {
                let _ = self.app.emit(EVENT_SESSION_TITLE_UPDATED, p);
            }
            CoreEvent::FilesChanged(p) => {
                let _ = self.app.emit(EVENT_FILES_CHANGED, p);
            }
            CoreEvent::AvailableCommands(p) => {
                let _ = self.app.emit(EVENT_AVAILABLE_COMMANDS, p);
            }
            CoreEvent::ElicitationRequest(p) => {
                let _ = self.app.emit(EVENT_ELICITATION_REQUEST, p);
            }
        }
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let _ = notifications::ensure_windows_aumid_registered(
                &app.config().identifier,
                app.config()
                    .product_name
                    .as_deref()
                    .unwrap_or("Gemini Code"),
            );
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let db_path = app_data_dir.join("app.db");
            let store = Arc::new(AppStore::open(&db_path)?);
            let sink = Arc::new(TauriEventSink {
                app: app.handle().clone(),
                store: Arc::clone(&store),
            });
            let manager = Arc::new(SessionManager::new(sink, Arc::clone(&store)));

            app.manage(store);
            app.manage(manager);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_agy_health,
            commands::get_ui_preference,
            commands::set_ui_preference,
            commands::list_workspaces,
            commands::add_workspace,
            commands::remove_workspace,
            commands::list_sessions,
            commands::start_session,
            commands::close_session,
            commands::send_prompt,
            commands::cancel_turn,
            commands::respond_permission,
            commands::respond_elicitation,
            commands::get_pending_elicitations,
            commands::update_session_options,
            commands::list_models,
            commands::rename_session,
            commands::delete_session,
            commands::pin_session,
            commands::list_mcp_servers,
            commands::toggle_mcp_server,
            commands::list_plugins,
            commands::toggle_plugin,
            commands::list_agents,
            commands::read_cli_settings,
            commands::update_cli_settings,
            commands::get_model_usage_overview,
            commands::get_session_context,
            commands::get_session_history,
            commands::get_session_changed_files,
            commands::compact_session,
            commands::get_notification_preferences,
            commands::set_notification_preferences,
            commands::send_test_notification,
            commands::list_active_sessions,
            commands::get_pane_layout,
            commands::save_pane_layout,
            commands::read_text_file,
            commands::list_workspace_dir,
            commands::search_workspace_files,
            commands::read_workspace_file,
            commands::list_workspace_rules,
            commands::search_mentions,
            commands::list_slash_commands,
            commands::fork_session,
            commands::ask_btw,
            commands::inspect_media_attachment,
            commands::get_customizations_overview,
            commands::read_customization_file,
            commands::get_permission_sandbox_overview,
            commands::update_permission_sandbox_settings
        ])
        .build(tauri::generate_context!())
        .expect("error while building Gemini Code");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(manager) = app_handle.try_state::<Arc<SessionManager>>() {
                tauri::async_runtime::block_on(manager.shutdown_all());
            }
        }
    });
}
