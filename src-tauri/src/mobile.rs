//! Android (and iOS) stand-ins for the desktop-only commands (docs/features/android-boox-spike.md).
//!
//! The frontend calls these commands whenever it runs inside Tauri, so on a phone or tablet they exist and answer
//! "nothing to do": no self-updater (a sideloaded APK is replaced by hand), no native menu bar, no floating Now window.
//! The real modules (`updater`, `menu`, `overlay`) are `cfg(desktop)`; names and argument shapes match them, so
//! `generate_handler!` lists one set of commands for every target. The stubs take no arguments: the frontend's extra
//! ones are ignored.
//!
//! The Mac App Store build (no `direct` feature) uses the `updater` stand-in too: the store updates it (ADR 025).

pub mod updater {
  use serde_json::{json, Value};
  use tauri::AppHandle;

  /// The updater is off, the same answer a desktop build gives while the public key is still the placeholder.
  #[tauri::command]
  pub async fn update_check(app: AppHandle) -> Result<Value, Value> {
    Ok(json!({ "status": "not-configured", "currentVersion": app.package_info().version.to_string() }))
  }

  #[tauri::command]
  pub async fn update_state() -> Result<Value, ()> {
    Ok(json!({ "last": null, "lastCheckedAt": null, "installing": false }))
  }

  #[tauri::command]
  pub async fn update_install() -> Result<(), Value> {
    Err(json!({ "kind": "no_update" }))
  }
}

#[cfg(mobile)]
pub mod menu {
  #[tauri::command]
  pub fn menu_install() -> Result<(), String> {
    Ok(())
  }
}

#[cfg(mobile)]
pub mod overlay {
  use serde_json::Value;

  #[tauri::command]
  pub async fn overlay_sync() -> Result<(), String> {
    Ok(())
  }

  #[tauri::command]
  pub async fn overlay_ready() -> Result<Option<Value>, String> {
    Ok(None)
  }

  #[tauri::command]
  pub async fn overlay_action() -> Result<(), String> {
    Ok(())
  }

  #[tauri::command]
  pub async fn live_activity_status() -> Result<&'static str, String> {
    Ok("unsupported")
  }
}
