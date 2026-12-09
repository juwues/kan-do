//! WebKit settings for the webview frame-timing profile (docs/perf/2026-12-webview-drag-profile.md). Debug builds only,
//! and only when `KANDO_PERF_WEBKIT` is set: a release build never reads the variable, a normal `tauri dev` run never
//! sets it, so nothing changes for users.
//!
//! `KANDO_PERF_WEBKIT` is a comma-separated list:
//! - `no-occlusion`: `-[WKWebView _setWindowOcclusionDetectionEnabled:NO]` (private). The sandbox window sits behind
//!   every other window (docs/testing/tauri-dev-sandbox.md "Capturing the window"); an occluded window counts as hidden
//!   to WebKit, which then stops rendering, so a frame-timing run needs the page to keep counting as visible.
//! - `fps-uncapped`: turns the WebKit feature `PreferPageRenderingUpdatesNear60FPSEnabled` off through the private
//!   `-[WKPreferences _setEnabled:forFeature:]`, so rendering updates may follow a display above 60 Hz (ProMotion).
//! - `fps-capped`: turns the same feature on (WebKit's default), for an A/B run with an explicit value.
//!
//! Every step logs what it found and did (`perf_probe:` lines in the sandbox log), including a selector WebKit lacks.

#[cfg(all(target_os = "macos", debug_assertions))]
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

#[cfg(not(all(target_os = "macos", debug_assertions)))]
pub fn apply<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}

#[cfg(all(target_os = "macos", debug_assertions))]
mod native {
  use objc2::rc::Retained;
  use objc2::runtime::{AnyClass, AnyObject, Bool, Sel};
  use objc2::{msg_send, sel};
  use objc2_foundation::NSString;
  use std::ffi::c_void;

  const FPS_FEATURE: &str = "PreferPageRenderingUpdatesNear60FPSEnabled";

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
    unsafe { set_fps_feature(view, fps) };
  }

  /// Logs the feature's current value and, with `enabled`, sets it.
  unsafe fn set_fps_feature(view: &AnyObject, enabled: Option<bool>) {
    let Some(class) = AnyClass::get(c"WKPreferences") else { return };
    if !unsafe { msg_send![class, respondsToSelector: sel!(_features)] } {
      log::warn!("perf_probe: WKPreferences has no _features");
      return;
    }
    let config: Retained<AnyObject> = unsafe { msg_send![view, configuration] };
    let prefs: Retained<AnyObject> = unsafe { msg_send![&*config, preferences] };
    let features: Retained<AnyObject> = unsafe { msg_send![class, _features] };
    let count: usize = unsafe { msg_send![&*features, count] };
    for index in 0..count {
      let feature: Retained<AnyObject> = unsafe { msg_send![&*features, objectAtIndex: index] };
      let key: Retained<NSString> = unsafe { msg_send![&*feature, key] };
      if key.to_string() != FPS_FEATURE {
        continue;
      }
      let before: Bool = unsafe { msg_send![&*prefs, _isEnabledForFeature: &*feature] };
      if let Some(value) = enabled {
        let _: () = unsafe { msg_send![&*prefs, _setEnabled: Bool::new(value), forFeature: &*feature] };
      }
      let after: Bool = unsafe { msg_send![&*prefs, _isEnabledForFeature: &*feature] };
      log::info!("perf_probe: {FPS_FEATURE} {} -> {}", before.as_bool(), after.as_bool());
      return;
    }
    log::warn!("perf_probe: feature {FPS_FEATURE} not found among {count} WebKit features");
  }
}
