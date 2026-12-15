//! iOS: lets the main web view's root scroll view bounce, so the CSS decides (#1300).
//!
//! wry turns `scrollView.bounces` off on iOS when it creates the web view. WebKit then drives the root scroll view's
//! `bounces` from the root element's `overscroll-behavior`, but only when that value changes: a page whose root stays
//! `auto` from the first style (the iPad width, `assets/css/utilities.css`) never makes WebKit write it, and the document
//! stopped dead at its ends. Setting `bounces` back on once at start leaves the rest to the CSS: a root that computes
//! `none` (the phone pages, the Mac app and Android never run this) still turns it off, `auto` keeps it on (read with
//! `lldb` in the simulator, docs/features/ios-spike.md). Child scroll views (columns, sheets) are WebKit's own and
//! never touched here. The selectors are public UIKit API.

/// Switches `bounces` on for the main window's root `WKScrollView`. No effect off iOS.
#[cfg(target_os = "ios")]
pub fn allow_root_bounce<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
  use objc2::msg_send;
  use objc2::runtime::AnyObject;
  use tauri::Manager;
  let Some(window) = app.get_webview_window("main") else {
    log::warn!("ios_scroll: no main window, root bounce left as is");
    return;
  };
  let result = window.with_webview(|platform| {
    // SAFETY: `with_webview` runs this on the main thread and `inner()` is the live `WKWebView` of the main window;
    // `scrollView` and `setBounces:` are public UIKit/WebKit API that the web view and its scroll view answer.
    unsafe {
      let webview: &AnyObject = &*platform.inner().cast();
      let scroll_view: &AnyObject = msg_send![webview, scrollView];
      let _: () = msg_send![scroll_view, setBounces: true];
    }
    log::info!("ios_scroll: root scroll view bounces on, the CSS decides");
  });
  if let Err(error) = result {
    log::warn!("ios_scroll: with_webview failed, root bounce left as is: {error}");
  }
}

#[cfg(not(target_os = "ios"))]
pub fn allow_root_bounce<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}
