//! iOS: a data folder outside the app container (#1338).
//!
//! The Files folder picker, the security-scoped bookmark and the iCloud download are Swift
//! (`gen/apple/Sources/app/KandoFolderAccess.swift`), compiled into the app binary, not into this crate (the same reason
//! and the same Objective-C runtime lookup as `ios_glass.rs`). This module is the Rust side: `data_file.rs` stores the
//! bookmark in `data-location.json` and resolves it here before the first read, so the folder's access is open before
//! any plain file call touches it. The Mac App Store build has the same need and its own calls (`mac_folder.rs`, ADR 025). In
//! every other build each call answers "unsupported" and nothing is ever stored.

use std::path::{Path, PathBuf};

/// A folder the user picked, with the bookmark that finds it again on the next launch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picked {
    pub folder: PathBuf,
    pub bookmark: Vec<u8>,
}

/// A stored bookmark, resolved: where the folder is now, a fresh bookmark of it, and whether the system marked the stored
/// one stale. The data file stores the fresh one when it was stale or the folder is at a new path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resolved {
    pub folder: PathBuf,
    pub fresh: Option<Vec<u8>>,
    pub stale: bool,
}

/// Resolves a bookmark and opens the folder's access; injectable so the data file's tests need no iOS.
pub type BookmarkResolver = dyn Fn(&[u8]) -> Result<Resolved, String> + Send + Sync;

/// The name iCloud gives an offloaded file's placeholder: `.<name>.icloud` beside where the file was.
pub fn cloud_placeholder(file: &Path) -> Option<PathBuf> {
    let name = file.file_name()?.to_str()?;
    let placeholder = file.with_file_name(format!(".{name}.icloud"));
    placeholder.exists().then_some(placeholder)
}

#[cfg(target_os = "ios")]
mod native {
    use super::{Picked, Resolved};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::msg_send;
    use objc2_foundation::{NSData, NSString};
    use std::path::{Path, PathBuf};

    fn class() -> Result<&'static AnyClass, String> {
        AnyClass::get(c"KandoFolderAccess").ok_or_else(|| "class KandoFolderAccess is not in the app binary".to_string())
    }

    /// Reads one `KandoPickedFolder`: `(path, bookmark, error)`.
    ///
    /// SAFETY (caller): `answer` is a live `KandoPickedFolder`, whose three properties are optional `NSString` /
    /// `NSData` / `NSString`.
    unsafe fn read_answer(answer: &AnyObject) -> (Option<PathBuf>, Option<Vec<u8>>, Option<String>) {
        let path: Option<Retained<NSString>> = msg_send![answer, path];
        let bookmark: Option<Retained<NSData>> = msg_send![answer, bookmark];
        let error: Option<Retained<NSString>> = msg_send![answer, error];
        (path.map(|path| PathBuf::from(path.to_string())), bookmark.map(|data| data.to_vec()), error.map(|error| error.to_string()))
    }

    pub fn resolve(bookmark: &[u8]) -> Result<Resolved, String> {
        let class = class()?;
        let data = NSData::with_bytes(bookmark);
        // SAFETY: `+[KandoFolderAccess resolveBookmark:]` is our own Swift class method taking `NSData` and returning
        // a non-null `KandoPickedFolder`; it touches no UI, so any thread may call it.
        let answer: Retained<AnyObject> = unsafe { msg_send![class, resolveBookmark: &*data] };
        // SAFETY: `answer` is the `KandoPickedFolder` just returned; `stale` is a `BOOL` property.
        let stale: objc2::runtime::Bool = unsafe { msg_send![&*answer, stale] };
        // SAFETY: as above.
        match unsafe { read_answer(&answer) } {
            (Some(folder), fresh, None) => Ok(Resolved { folder, fresh, stale: stale.as_bool() }),
            (_, _, Some(error)) => Err(error),
            (None, _, None) => Err("the bookmark resolved to no path".into()),
        }
    }

    pub fn request_download(file: &Path) {
        let Ok(class) = class() else { return };
        let path = NSString::from_str(&file.to_string_lossy());
        // SAFETY: `+[KandoFolderAccess startDownloadAt:]` takes an `NSString` path and returns nothing.
        let () = unsafe { msg_send![class, startDownloadAt: &*path] };
    }

    pub async fn pick<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<Option<Picked>, String> {
        use std::sync::Mutex;
        let (sender, receiver) = tokio::sync::oneshot::channel::<Result<Option<Picked>, String>>();
        let sender = Mutex::new(Some(sender));
        let answer = move |result: Result<Option<Picked>, String>| {
            if let Some(sender) = sender.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take() {
                let _ = sender.send(result);
            }
        };
        app.run_on_main_thread(move || {
            let class = match class() {
                Ok(class) => class,
                Err(error) => return answer(Err(error)),
            };
            let block = block2::RcBlock::new(move |picked: *mut AnyObject| {
                // SAFETY: Swift passes a live `KandoPickedFolder` or nil (cancelled).
                let result = match unsafe { picked.as_ref() } {
                    None => Ok(None),
                    Some(picked) => match unsafe { read_answer(picked) } {
                        (Some(folder), Some(bookmark), None) => Ok(Some(Picked { folder, bookmark })),
                        (_, _, Some(error)) => Err(error),
                        _ => Err("the picker answered without a folder".into()),
                    },
                };
                answer(result);
            });
            // SAFETY: `+[KandoFolderAccess pickWithCompletion:]` takes an escaping block `(KandoPickedFolder?) -> Void`,
            // which Swift copies; it is called on the main thread, as UIKit requires.
            let () = unsafe { msg_send![class, pickWithCompletion: &*block] };
        })
        .map_err(|error| error.to_string())?;
        receiver.await.map_err(|_| "the folder picker closed without an answer".to_string())?
    }
}

/// Resolves a stored bookmark and opens the folder's access (iOS and the sandboxed Mac App Store build, `mac_folder.rs`);
/// elsewhere unsupported.
pub fn resolve_bookmark(bookmark: &[u8]) -> Result<Resolved, String> {
    #[cfg(target_os = "ios")]
    {
        native::resolve(bookmark)
    }
    #[cfg(not(target_os = "ios"))]
    {
        crate::mac_folder::resolve(bookmark)
    }
}

/// Asks iCloud to download an offloaded file (iOS, Mac App Store build); elsewhere nothing.
pub fn request_download(file: &Path) {
    #[cfg(target_os = "ios")]
    native::request_download(file);
    #[cfg(not(target_os = "ios"))]
    crate::mac_folder::request_download(file);
}

/// Opens the Files folder picker (iOS) or, in the Mac App Store build, the open panel plus its security-scoped bookmark.
/// `Ok(None)` when cancelled; elsewhere unsupported (the direct desktop build picks through tauri-plugin-dialog in the web
/// view, Android through its own bridge).
pub async fn pick_folder<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<Option<Picked>, String> {
    #[cfg(target_os = "ios")]
    {
        native::pick(app).await
    }
    #[cfg(not(target_os = "ios"))]
    {
        crate::mac_folder::pick(app).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn a_cloud_placeholder_is_found_beside_the_missing_file() {
        let root = TempDir::new().unwrap();
        let file = root.path().join("kan-do-data.json");
        assert_eq!(cloud_placeholder(&file), None);
        std::fs::write(root.path().join(".kan-do-data.json.icloud"), b"plist").unwrap();
        assert_eq!(cloud_placeholder(&file), Some(root.path().join(".kan-do-data.json.icloud")));
    }

    #[test]
    fn a_build_without_a_sandbox_resolves_nothing() {
        if cfg!(target_os = "ios") || crate::APP_STORE {
            return;
        }
        assert!(resolve_bookmark(b"bookmark").is_err());
    }
}
