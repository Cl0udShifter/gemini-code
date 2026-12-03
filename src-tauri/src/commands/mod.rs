use crate::agy;
use crate::core::AgyHealthStatus;

#[tauri::command]
pub async fn check_agy_health(override_path: Option<String>) -> AgyHealthStatus {
    agy::check_health(override_path.as_deref()).await
}
