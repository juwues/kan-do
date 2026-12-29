//! Lets the main window render above 60 Hz on a ProMotion display (#1136, D1).
//!
//! WKWebView keeps WebKit's feature `PreferPageRenderingUpdatesNear60FPSEnabled` on, so `requestAnimationFrame`, CSS
//! transitions and a drag run at 60 Hz at most, also on a 120 Hz display (measured: docs/perf/2026-12-webview-drag-profile.md).
//! At startup this switches the feature off on the main window's `WKWebView` through the private
//! `-[WKPreferences _setEnabled:forFeature:]`, the feature object taken from `+[WKPreferences _features]` by its key.
//! Private API in the notarized build is accepted the same way as the Now window's `_setPreventsActivation:` (ADR 020):
//! every selector is sent only to an object that answers it, so a macOS that drops or renames one keeps WebKit's 60 Hz,
//! logs one warning and starts normally.
//!
//! Main window only: wry gives every webview its own `WKWebViewConfiguration` (kan-do passes none), so the floating Now
//! window keeps WebKit's default, and its endless glint animation does not render at 120 Hz. macOS Low Power Mode still
//! halves the rate (WebKit policy, not reachable from here). The debug-only `perf_probe` runs after this and may set the
//! feature back on (`KANDO_PERF_WEBKIT=fps-capped`) for an A/B baseline.

/// The WebKit feature key that caps rendering updates near 60 fps.
#[cfg_attr(all(target_os = "macos", not(feature = "direct")), allow(dead_code))]
pub const FPS_FEATURE: &str = "PreferPageRenderingUpdatesNear60FPSEnabled";

/// Position of `name` among WebKit's feature keys, in the order `+[WKPreferences _features]` lists them.
#[cfg_attr(all(target_os = "macos", not(feature = "direct")), allow(dead_code))]
pub fn feature_index<S: AsRef<str>>(keys: &[S], name: &str) -> Option<usize> {
  keys.iter().position(|key| key.as_ref() == name)
}

/// Switches the 60 fps preference off on the main window. No effect off macOS, and not in the Mac App Store build: App
/// Review allows public APIs only (guideline 2.5.1, ADR 025), so that build renders at WebKit's 60 Hz.
#[cfg(all(target_os = "macos", feature = "direct"))]
pub fn lift_60fps_cap<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
  use tauri::Manager;
  let Some(window) = app.get_webview_window("main") else {
    log::warn!("webview_rate: no main window, {FPS_FEATURE} left as is");
    return;
  };
  let result = window.with_webview(|platform| {
    // SAFETY: `with_webview` runs this on the main thread and `inner()` is the live `WKWebView` of the main window.
    let outcome = unsafe { native::set_on_webview(platform.inner(), Some(false)) };
    outcome.log("webview_rate");
  });
  if let Err(error) = result {
    log::warn!("webview_rate: with_webview failed, {FPS_FEATURE} left as is: {error}");
  }
}

#[cfg(not(all(target_os = "macos", feature = "direct")))]
pub fn lift_60fps_cap<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}

/// What a lookup or switch of the feature found. `Missing` leaves the preference untouched.
#[cfg_attr(all(target_os = "macos", not(feature = "direct")), allow(dead_code))]
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
  /// The feature's value before and after (equal when only read).
  Set { before: bool, after: bool },
  /// What WebKit lacks: a class, a selector or the feature itself.
  Missing(String),
}

#[cfg_attr(all(target_os = "macos", not(feature = "direct")), allow(dead_code))]
impl Outcome {
  pub fn log(&self, prefix: &str) {
    match self {
      Outcome::Set { before, after } => log::info!("{prefix}: {FPS_FEATURE} {before} -> {after}"),
      Outcome::Missing(what) => log::warn!("{prefix}: {what}; {FPS_FEATURE} left as is (60 Hz)"),
    }
  }
}

#[cfg(all(target_os = "macos", feature = "direct"))]
pub(crate) mod native {
  use super::{feature_index, Outcome, FPS_FEATURE};
  use objc2::rc::Retained;
  use objc2::runtime::{AnyClass, AnyObject, Bool, Sel};
  use objc2::{msg_send, sel};
  use objc2_foundation::NSString;
  use std::ffi::c_void;

  unsafe fn responds(object: &AnyObject, selector: Sel) -> bool {
    let answer: Bool = unsafe { msg_send![object, respondsToSelector: selector] };
    answer.as_bool()
  }

  /// Reads and, with `enabled`, sets the 60 fps feature on the preferences of `webview`.
  ///
  /// # Safety
  /// `webview` is a live `WKWebView`, called on the main thread.
  pub unsafe fn set_on_webview(webview: *mut c_void, enabled: Option<bool>) -> Outcome {
    unsafe { set_named_on_webview(webview, FPS_FEATURE, enabled) }
  }

  /// As `set_on_webview`, for the feature `name` (the probe's missing-feature check passes a key WebKit lacks).
  ///
  /// # Safety
  /// `webview` is a live `WKWebView`, called on the main thread.
  pub unsafe fn set_named_on_webview(webview: *mut c_void, name: &str, enabled: Option<bool>) -> Outcome {
    let view: &AnyObject = unsafe { &*webview.cast::<AnyObject>() };
    if !unsafe { responds(view, sel!(configuration)) } {
      return Outcome::Missing("WKWebView has no configuration".into());
    }
    let config: Retained<AnyObject> = unsafe { msg_send![view, configuration] };
    let prefs: Retained<AnyObject> = unsafe { msg_send![&*config, preferences] };
    unsafe { set_feature(&prefs, name, enabled) }
  }

  /// Reads and, with `enabled`, sets the WebKit feature `name` on `prefs`. Every private selector is sent only after
  /// `respondsToSelector:` answered yes.
  ///
  /// # Safety
  /// `prefs` is a live `WKPreferences`.
  pub unsafe fn set_feature(prefs: &AnyObject, name: &str, enabled: Option<bool>) -> Outcome {
    let Some(class) = AnyClass::get(c"WKPreferences") else {
      return Outcome::Missing("no class WKPreferences".into());
    };
    let class_object: &AnyObject = class.as_ref();
    if !unsafe { responds(class_object, sel!(_features)) } {
      return Outcome::Missing("WKPreferences has no _features".into());
    }
    for selector in [sel!(_isEnabledForFeature:), sel!(_setEnabled:forFeature:)] {
      if !unsafe { responds(prefs, selector) } {
        return Outcome::Missing(format!("WKPreferences has no {}", selector.name().to_string_lossy()));
      }
    }
    let features: Retained<AnyObject> = unsafe { msg_send![class, _features] };
    let count: usize = unsafe { msg_send![&*features, count] };
    let mut items = Vec::with_capacity(count);
    let mut keys = Vec::with_capacity(count);
    for index in 0..count {
      let feature: Retained<AnyObject> = unsafe { msg_send![&*features, objectAtIndex: index] };
      let key = if unsafe { responds(&feature, sel!(key)) } {
        let key: Retained<NSString> = unsafe { msg_send![&*feature, key] };
        key.to_string()
      } else {
        String::new()
      };
      items.push(feature);
      keys.push(key);
    }
    let Some(index) = feature_index(&keys, name) else {
      return Outcome::Missing(format!("feature {name} not found among {count} WebKit features"));
    };
    let feature = &*items[index];
    let before: Bool = unsafe { msg_send![prefs, _isEnabledForFeature: feature] };
    if let Some(value) = enabled {
      let _: () = unsafe { msg_send![prefs, _setEnabled: Bool::new(value), forFeature: feature] };
    }
    let after: Bool = unsafe { msg_send![prefs, _isEnabledForFeature: feature] };
    Outcome::Set { before: before.as_bool(), after: after.as_bool() }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn finds_a_feature_by_its_key() {
    let keys = ["AsyncClipboardAPIEnabled", FPS_FEATURE, "WebGLEnabled"];
    assert_eq!(feature_index(&keys, FPS_FEATURE), Some(1));
  }

  #[test]
  fn a_missing_feature_is_none() {
    let keys = ["AsyncClipboardAPIEnabled", "WebGLEnabled"];
    assert_eq!(feature_index(&keys, FPS_FEATURE), None);
    assert_eq!(feature_index::<&str>(&[], FPS_FEATURE), None);
  }

  // The real WebKit is not reachable here: any WebKit class touched from the unbundled test binary gets it
  // SIGKILLed. The real switch and its missing-feature path are checked in a sandboxed `tauri dev` run
  // (`KANDO_PERF_WEBKIT=fps-missing`, perf_probe.rs).
}

