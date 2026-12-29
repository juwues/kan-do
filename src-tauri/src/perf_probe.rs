//! WebKit settings for the webview frame-timing profile (docs/perf/2026-12-webview-drag-profile.md). Debug builds only,
//! and only when `KANDO_PERF_WEBKIT` is set: a release build never reads the variable, a normal `tauri dev` run never
//! sets it, so nothing changes for users.
//!
//! `KANDO_PERF_WEBKIT` is a comma-separated list:
//! - `no-occlusion`: `-[WKWebView _setWindowOcclusionDetectionEnabled:NO]` (private). The sandbox window sits behind
//!   every other window (docs/testing/tauri-dev-sandbox.md "Capturing the window"); an occluded window counts as hidden
//!   to WebKit, which then stops rendering, so a frame-timing run needs the page to keep counting as visible.
//! - `fps-capped`: turns the WebKit feature `PreferPageRenderingUpdatesNear60FPSEnabled` back on (WebKit's default, 60 Hz
//!   at most), for an A/B baseline. Every build switches it off at startup since #1136 (`webview_rate.rs`), so the
//!   uncapped rate is the default.
//! - `fps-uncapped`: turns the same feature off explicitly (the default since #1136; kept for older run commands).
//! - `fps-missing`: runs the shipped lookup with a feature key WebKit lacks, to show that a macOS without the feature
//!   leaves the preference untouched and only logs a warning (the 60 Hz fallback of #1136).
//!
//! Every step logs what it found and did (`perf_probe:` lines in the sandbox log), including a selector WebKit lacks.

#[cfg(all(target_os = "macos", debug_assertions, feature = "direct"))]
pub fn apply<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
  use tauri::Manager;
  let Some(value) = std::env::var_os("KANDO_PERF_WEBKIT") else { return };
  let options: Vec<String> = value.to_string_lossy().split(',').map(|s| s.trim().to_string()).collect();
  let Some(window) = app.get_webview_window("main") else {
    log::warn!("perf_probe: no main window");
    return;
  };
  let result = window.with_webview(move |platform| {
    // SAFETY: `with_webview` runs this on the main thread and `inner()` is the live `WKWebView` of the main window.
    unsafe { native::apply(platform.inner(), &options) };
  });
  if let Err(error) = result {
    log::warn!("perf_probe: with_webview failed: {error}");
  }
}

#[cfg(not(all(target_os = "macos", debug_assertions, feature = "direct")))]
pub fn apply<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}

#[cfg(all(target_os = "macos", debug_assertions, feature = "direct"))]
mod native {
  use objc2::runtime::{AnyObject, Bool, Sel};
  use objc2::{msg_send, sel};
  use std::ffi::c_void;

  unsafe fn responds(object: &AnyObject, selector: Sel) -> bool {
    let answer: Bool = unsafe { msg_send![object, respondsToSelector: selector] };
    answer.as_bool()
  }

  /// # Safety
  /// `webview` is a live `WKWebView`, called on the main thread.
  pub unsafe fn apply(webview: *mut c_void, options: &[String]) {
    let view: &AnyObject = unsafe { &*webview.cast::<AnyObject>() };
    if options.iter().any(|o| o == "no-occlusion") {
      if unsafe { responds(view, sel!(_setWindowOcclusionDetectionEnabled:)) } {
        let _: () = unsafe { msg_send![view, _setWindowOcclusionDetectionEnabled: Bool::NO] };
        log::info!("perf_probe: window occlusion detection off");
      } else {
        log::warn!("perf_probe: WKWebView has no _setWindowOcclusionDetectionEnabled:");
      }
    }
    let fps = if options.iter().any(|o| o == "fps-uncapped") {
      Some(false)
    } else if options.iter().any(|o| o == "fps-capped") {
      Some(true)
    } else {
      None
    };
    if options.iter().any(|o| o == "fps-missing") {
      let outcome = unsafe {
        crate::webview_rate::native::set_named_on_webview(webview, "KandoNoSuchWebKitFeature", Some(false))
      };
      outcome.log("perf_probe");
    }
    // The shipped switch (`webview_rate`, #1136) already ran; this logs the value and applies an explicit A/B value.
    let outcome = unsafe { crate::webview_rate::native::set_on_webview(webview, fps) };
    outcome.log("perf_probe");
  }
}
