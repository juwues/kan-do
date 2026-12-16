//! iOS: installs the native Liquid Glass app bar over the main web view (#1332).
//!
//! The layer is Swift (`gen/apple/Sources/app/KandoGlassBar.swift`), compiled into the app binary, not into this crate:
//! the crate is also built as a cdylib, which cannot link a symbol only the app binary defines. So Rust finds it at run
//! time through the Objective-C runtime (D3): the class `KandoGlassBar` and its class method `installOn:` (a `BOOL`,
//! false below iOS 26). A missing class is a log line, never a failure: the web keeps its CSS bar (#1326).

/// Installs the glass bar over the main window's `WKWebView`. No effect off iOS.
#[cfg(target_os = "ios")]
pub fn install_glass_bar<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
  use objc2::msg_send;
  use objc2::runtime::{AnyClass, AnyObject, Bool};
  use tauri::Manager;
  let Some(window) = app.get_webview_window("main") else {
    log::warn!("ios_glass: no main window, the web bar stays");
    return;
  };
  let result = window.with_webview(|platform| {
    let Some(class) = AnyClass::get(c"KandoGlassBar") else {
      log::warn!("ios_glass: class KandoGlassBar not in the app binary, the web bar stays");
      return;
    };
    // SAFETY: `with_webview` runs this on the main thread and `inner()` is the live `WKWebView` of the main window;
    // `+[KandoGlassBar installOn:]` is our own Swift class method taking a `WKWebView` and returning a `BOOL`.
    let installed: Bool = unsafe {
      let webview: &AnyObject = &*platform.inner().cast();
      msg_send![class, installOn: webview]
    };
    if installed.as_bool() {
      log::info!("ios_glass: native glass bar installed");
    } else {
      log::info!("ios_glass: iOS before 26, the web bar stays");
    }
  });
  if let Err(error) = result {
    log::warn!("ios_glass: with_webview failed, the web bar stays: {error}");
  }
}

#[cfg(not(target_os = "ios"))]
pub fn install_glass_bar<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}
