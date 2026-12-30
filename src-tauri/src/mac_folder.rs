//! The data folder of the sandboxed Mac App Store build (ADR 025).
//!
//! Two kinds of folder lie outside the app's sandbox container and need their access opened at every launch:
//!
//! - **A folder the user picked.** The open panel grants access for the running process only; a security-scoped bookmark
//!   (entitlement `files.bookmarks.app-scope`) brings it back.
//! - **The app's own iCloud folder** ("Kan-do" in iCloud Drive, [`ICLOUD_CONTAINER`]). Asking `NSFileManager` for it opens
//!   its access; `data-location.json` stores the marker [`ICLOUD_BOOKMARK`] in the bookmark's place, so the data file
//!   resolves it before the first read and tries again while iCloud is off, with the path of the iOS bookmark
//!   (`DataFile::apply_resolved`, #1338).
//!
//! Every other build answers "unsupported"; the direct Mac build is not sandboxed and reaches both folders by path.

#[cfg(any(all(target_os = "macos", not(feature = "direct")), test))]
use std::time::{Duration, Instant};
use std::path::Path;

use crate::ios_folder::{Picked, Resolved};

/// The iCloud container. It must equal the one in `src-tauri/app-store/entitlements.plist` and `Info.plist`
/// (`tests/config/app-store.test.ts`) and can never be renamed once a user has data in it.
#[cfg_attr(not(all(target_os = "macos", not(feature = "direct"))), allow(dead_code))]
pub const ICLOUD_CONTAINER: &str = "iCloud.io.github.jaylouiz.kando";

/// Stored instead of a bookmark when the data folder is the iCloud folder. No real bookmark starts like this (`book`).
#[cfg_attr(not(all(target_os = "macos", not(feature = "direct"))), allow(dead_code))]
pub const ICLOUD_BOOKMARK: &[u8] = b"kan-do:icloud-container";

/// How long "In iCloud speichern" waits for a data file another device may have put there. A Mac that opens the container
/// for the first time learns its contents with a delay; without the wait it would look empty and a second file would be
/// written beside the first (iCloud then keeps both, and the app shows the conflict copy: nothing is lost).
#[cfg(all(target_os = "macos", not(feature = "direct")))]
const FIRST_LOOK: Duration = Duration::from_secs(6);

/// Polls until `found` answers true or `limit` is over.
#[cfg(any(all(target_os = "macos", not(feature = "direct")), test))]
fn wait_until(limit: Duration, step: Duration, mut found: impl FnMut() -> bool) -> bool {
    let start = Instant::now();
    loop {
        if found() {
            return true;
        }
        if start.elapsed() >= limit {
            return false;
        }
        std::thread::sleep(step);
    }
}

#[cfg(all(target_os = "macos", not(feature = "direct")))]
mod native {
    use super::{Picked, Resolved, FIRST_LOOK, ICLOUD_BOOKMARK, ICLOUD_CONTAINER};
    use objc2::rc::Retained;
    use objc2::runtime::Bool;
    use objc2_foundation::{
        NSData, NSFileManager, NSString, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions, NSURL,
    };
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    fn file_url(path: &Path) -> Retained<NSURL> {
        NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
    }

    fn bookmark_of(url: &NSURL) -> Result<Vec<u8>, String> {
        url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
            NSURLBookmarkCreationOptions::WithSecurityScope,
            None,
            None,
        )
        .map(|data| data.to_vec())
        .map_err(|error| error.localizedDescription().to_string())
    }

    /// The `Documents` folder of the iCloud container (the part iCloud Drive shows), created when missing. `None` while
    /// iCloud is not available to the app. May block: never on the main thread.
    pub fn icloud_folder() -> Option<Picked> {
        let manager = NSFileManager::defaultManager();
        let root = manager.URLForUbiquityContainerIdentifier(Some(&NSString::from_str(ICLOUD_CONTAINER)))?;
        let folder = PathBuf::from(root.path()?.to_string()).join("Documents");
        if let Err(error) = std::fs::create_dir_all(&folder) {
            log::warn!("data: the iCloud folder could not be created: {}", error.kind());
            return None;
        }
        Some(Picked { folder, bookmark: ICLOUD_BOOKMARK.to_vec() })
    }

    pub fn wait_for_data_file(file: &Path) -> bool {
        request_download(file);
        super::wait_until(FIRST_LOOK, Duration::from_millis(250), || {
            file.exists() || crate::ios_folder::cloud_placeholder(file).is_some()
        })
    }

    pub fn resolve(bookmark: &[u8]) -> Result<Resolved, String> {
        if bookmark == ICLOUD_BOOKMARK {
            let picked = icloud_folder().ok_or("iCloud Drive is off for Kan-do, or this Mac is not signed in to iCloud")?;
            return Ok(Resolved { folder: picked.folder, fresh: Some(picked.bookmark), stale: false });
        }
        let data = NSData::with_bytes(bookmark);
        let mut stale = Bool::NO;
        // SAFETY: `stale` outlives the call and is a valid `BOOL`; every other argument is a live object or nil.
        let url = unsafe {
            NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                &data,
                NSURLBookmarkResolutionOptions::WithSecurityScope | NSURLBookmarkResolutionOptions::WithoutUI,
                None,
                &mut stale,
            )
        }
        .map_err(|error| error.localizedDescription().to_string())?;
        // SAFETY: a plain message to a live URL. The access stays open for the whole session, like on iOS.
        if !unsafe { url.startAccessingSecurityScopedResource() } {
            return Err("macOS no longer grants access to the folder".into());
        }
        let folder = PathBuf::from(url.path().ok_or("the bookmark resolved to no path")?.to_string());
        let fresh = bookmark_of(&url).ok();
        // The URL owns the open access: it is kept for the life of the process instead of closing with the value.
        std::mem::forget(url);
        Ok(Resolved { folder, fresh, stale: stale.as_bool() })
    }

    pub fn request_download(file: &Path) {
        // An error is the usual answer for a file that is not in iCloud or is not known yet: nothing to do then.
        let _ = NSFileManager::defaultManager().startDownloadingUbiquitousItemAtURL_error(&file_url(file));
    }

    pub async fn pick<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<Option<Picked>, String> {
        use tauri_plugin_dialog::DialogExt;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.dialog().file().set_can_create_directories(true).pick_folder(move |picked| {
            let _ = sender.send(picked);
        });
        let Some(picked) = receiver.await.map_err(|_| "the folder picker closed without an answer".to_string())? else {
            return Ok(None);
        };
        let folder = picked.into_path().map_err(|error| error.to_string())?;
        // The panel has granted this process access to the folder: the bookmark is what is left of it after a restart.
        let bookmark = bookmark_of(&file_url(&folder))?;
        Ok(Some(Picked { folder, bookmark }))
    }
}

/// Resolves a stored bookmark, or the iCloud marker, and opens the folder's access.
#[cfg(not(target_os = "ios"))]
pub fn resolve(bookmark: &[u8]) -> Result<Resolved, String> {
    #[cfg(all(target_os = "macos", not(feature = "direct")))]
    {
        native::resolve(bookmark)
    }
    #[cfg(not(all(target_os = "macos", not(feature = "direct"))))]
    {
        let _ = bookmark;
        Err("this build has no folder bookmarks".into())
    }
}

/// Asks iCloud to download a file it has offloaded.
#[cfg(not(target_os = "ios"))]
pub fn request_download(file: &Path) {
    #[cfg(all(target_os = "macos", not(feature = "direct")))]
    native::request_download(file);
    #[cfg(not(all(target_os = "macos", not(feature = "direct"))))]
    let _ = file;
}

/// The app's own iCloud folder, or `None` when this build has none or iCloud is off. May block for a while.
pub fn icloud_folder() -> Option<Picked> {
    #[cfg(all(target_os = "macos", not(feature = "direct")))]
    {
        native::icloud_folder()
    }
    #[cfg(not(all(target_os = "macos", not(feature = "direct"))))]
    {
        None
    }
}

/// Whether the iCloud folder holds the data file, after giving a fresh Mac a moment to learn about it.
pub fn wait_for_data_file(file: &Path) -> bool {
    #[cfg(all(target_os = "macos", not(feature = "direct")))]
    {
        native::wait_for_data_file(file)
    }
    #[cfg(not(all(target_os = "macos", not(feature = "direct"))))]
    {
        file.exists()
    }
}

/// The open panel, then the bookmark of the picked folder. `Ok(None)` when cancelled.
#[cfg(not(target_os = "ios"))]
pub async fn pick<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<Option<Picked>, String> {
    #[cfg(all(target_os = "macos", not(feature = "direct")))]
    {
        native::pick(app).await
    }
    #[cfg(not(all(target_os = "macos", not(feature = "direct"))))]
    {
        let _ = app;
        Err("this build picks a folder in the web view".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_icloud_marker_is_no_bookmark() {
        assert!(!ICLOUD_BOOKMARK.starts_with(b"book"), "a real bookmark starts with `book`");
    }

    #[test]
    fn the_first_look_ends_when_the_file_shows_up_or_the_time_is_over() {
        let mut looks = 0;
        assert!(wait_until(Duration::from_secs(5), Duration::ZERO, || {
            looks += 1;
            looks == 3
        }));
        assert_eq!(looks, 3);
        assert!(!wait_until(Duration::ZERO, Duration::ZERO, || false));
    }
}
