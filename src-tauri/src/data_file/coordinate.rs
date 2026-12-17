//! Coordinated access to the data folder's files on iOS (#1362, ADR 011).
//!
//! A folder in iCloud Drive or another File Provider (picked in #1338) is shared with the system's sync daemon: Apple asks
//! apps to read and write such files inside an `NSFileCoordinator` accessor, so the daemon downloads an evicted file before
//! a read and learns of a write (and uploads it). The two I/O seams every data-folder file call goes through
//! ([`super::guard::read_uncached`] and [`super::write_atomic_with`]) run their plain file calls inside [`read`] and
//! [`write`]. The temp file, the fsync, the deadline check and the rename of an atomic write all run inside one write
//! accessor on the target, so a write abandoned after its deadline still never lands.
//!
//! On at runtime on iOS only ([`coordinates_on`], D2 of #1362): the Mac keeps its plain calls. The native call also builds
//! on macOS so the unit tests below run a real coordinator.

use std::io;
use std::path::Path;

/// Whether reads and writes are coordinated on `os` (`std::env::consts::OS`).
pub(crate) fn coordinates_on(os: &str) -> bool {
    os == "ios"
}

/// Runs a read of `path` inside a coordinated read (iOS); elsewhere runs it directly.
pub(crate) fn read<T>(path: &Path, op: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if coordinates_on(std::env::consts::OS) {
        return native::coordinate(path, native::Access::Read, op);
    }
    let _ = path;
    op()
}

/// Runs a write that replaces `path` inside a coordinated write (iOS); elsewhere runs it directly.
pub(crate) fn write<T>(path: &Path, op: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if coordinates_on(std::env::consts::OS) {
        return native::coordinate(path, native::Access::Write, op);
    }
    let _ = path;
    op()
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub(crate) mod native {
    use std::cell::{Cell, RefCell};
    use std::io;
    use std::panic::{self, AssertUnwindSafe};
    use std::path::Path;
    use std::ptr::NonNull;

    use block2::StackBlock;
    use objc2_foundation::{
        NSError, NSFileCoordinator, NSFileCoordinatorReadingOptions, NSFileCoordinatorWritingOptions, NSString, NSURL,
    };

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum Access {
        Read,
        Write,
    }

    thread_local! {
        /// This thread is inside an accessor. A second coordination of the same file from inside an accessor (the
        /// guarded write re-reads its target right before the rename) would wait for the first one to end: it runs
        /// directly instead, already covered by the outer one.
        static INSIDE: Cell<bool> = const { Cell::new(false) };
    }

    #[cfg(test)]
    pub(crate) fn inside() -> bool {
        INSIDE.with(Cell::get)
    }

    /// Runs `op` inside a coordinated read or write of `path` and returns its result. The accessor runs synchronously
    /// on this thread; `op` runs at most once. A coordination that fails before the accessor runs is an error.
    pub(crate) fn coordinate<T>(path: &Path, access: Access, op: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        if INSIDE.with(Cell::get) {
            return op();
        }
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let coordinator = NSFileCoordinator::new();
        let op = RefCell::new(Some(op));
        let outcome: RefCell<Option<std::thread::Result<io::Result<T>>>> = RefCell::new(None);
        let accessor = StackBlock::new(|_url: NonNull<NSURL>| {
            let Some(op) = op.borrow_mut().take() else { return };
            INSIDE.with(|inside| inside.set(true));
            // A panic must not unwind through the Objective-C frames: it is caught here and resumed below.
            let result = panic::catch_unwind(AssertUnwindSafe(op));
            INSIDE.with(|inside| inside.set(false));
            *outcome.borrow_mut() = Some(result);
        });
        let mut error: Option<objc2::rc::Retained<NSError>> = None;
        match access {
            Access::Read => coordinator.coordinateReadingItemAtURL_options_error_byAccessor(
                &url,
                NSFileCoordinatorReadingOptions(0),
                Some(&mut error),
                &accessor,
            ),
            Access::Write => coordinator.coordinateWritingItemAtURL_options_error_byAccessor(
                &url,
                NSFileCoordinatorWritingOptions::ForReplacing,
                Some(&mut error),
                &accessor,
            ),
        }
        match outcome.into_inner() {
            Some(Ok(result)) => result,
            Some(Err(payload)) => panic::resume_unwind(payload),
            None => Err(io::Error::other(match error {
                Some(error) => format!("file coordination: {}", error.localizedDescription()),
                None => "file coordination did not run".to_string(),
            })),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coordination_is_on_for_ios_only() {
        assert!(coordinates_on("ios"));
        for os in ["macos", "android", "linux", "windows"] {
            assert!(!coordinates_on(os), "{os}");
        }
    }

    #[test]
    fn off_ios_the_seams_call_through() {
        if coordinates_on(std::env::consts::OS) {
            return;
        }
        assert_eq!(read(Path::new("/nowhere"), || Ok(1)).unwrap(), 1);
        assert_eq!(write(Path::new("/nowhere"), || Ok(2)).unwrap(), 2);
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    mod native_coordinator {
        use super::super::native::{coordinate, inside, Access};
        use crate::data_file::guard::read_uncached;
        use crate::data_file::write_atomic_plain;
        use std::io;
        use tempfile::TempDir;

        fn temp_files(dir: &std::path::Path) -> Vec<String> {
            std::fs::read_dir(dir)
                .unwrap()
                .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
                .filter(|name| name.starts_with(crate::data_file::TMP_PREFIX))
                .collect()
        }

        #[test]
        fn a_coordinated_write_lands_the_bytes_and_a_coordinated_read_returns_them() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("kan-do-data.json");
            coordinate(&file, Access::Write, || write_atomic_plain(&file, b"one", || Ok(()))).unwrap();
            coordinate(&file, Access::Write, || write_atomic_plain(&file, b"two", || Ok(()))).unwrap();
            assert_eq!(coordinate(&file, Access::Read, || read_uncached(&file)).unwrap(), b"two");
            assert!(temp_files(root.path()).is_empty());
        }

        #[test]
        fn a_write_abandoned_before_the_rename_keeps_the_previous_file() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("kan-do-data.json");
            coordinate(&file, Access::Write, || write_atomic_plain(&file, b"previous", || Ok(()))).unwrap();
            let failed = coordinate(&file, Access::Write, || {
                write_atomic_plain(&file, b"late", || Err(io::Error::new(io::ErrorKind::TimedOut, "abandoned")))
            })
            .unwrap_err();
            assert_eq!(failed.kind(), io::ErrorKind::TimedOut, "the accessor's own error comes back");
            assert_eq!(std::fs::read(&file).unwrap(), b"previous");
            assert!(temp_files(root.path()).is_empty());
        }

        #[test]
        fn a_missing_file_reads_as_not_found() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("kan-do-data.json");
            let missing = coordinate(&file, Access::Read, || read_uncached(&file)).unwrap_err();
            assert_eq!(missing.kind(), io::ErrorKind::NotFound, "the missing-file and placeholder rules key on NotFound");
        }

        #[test]
        fn a_missing_folder_reads_as_not_found() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("gone").join("kan-do-data.json");
            let missing = coordinate(&file, Access::Read, || read_uncached(&file)).unwrap_err();
            assert_eq!(missing.kind(), io::ErrorKind::NotFound);
        }

        #[test]
        fn a_read_nested_in_a_write_of_the_same_file_does_not_wait_for_it() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("kan-do-data.json");
            std::fs::write(&file, b"before").unwrap();
            let (sender, receiver) = std::sync::mpsc::channel();
            let nested = file.clone();
            std::thread::spawn(move || {
                let result = coordinate(&nested, Access::Write, || {
                    let seen = coordinate(&nested, Access::Read, || read_uncached(&nested))?;
                    write_atomic_plain(&nested, b"after", || Ok(()))?;
                    Ok(seen)
                });
                let _ = sender.send(result.map_err(|error| error.to_string()));
            });
            let seen = receiver.recv_timeout(std::time::Duration::from_secs(10)).expect("the nested read deadlocked");
            assert_eq!(seen.unwrap(), b"before");
            assert_eq!(std::fs::read(&file).unwrap(), b"after");
        }

        #[test]
        fn the_nesting_flag_is_set_inside_only_and_cleared_after_an_error_or_a_panic() {
            let root = TempDir::new().unwrap();
            let file = root.path().join("kan-do-data.json");
            std::fs::write(&file, b"x").unwrap();
            assert!(!inside());
            assert!(coordinate(&file, Access::Read, || Ok(inside())).unwrap());
            let _ = coordinate(&file, Access::Read, || Err::<(), _>(io::Error::other("fails inside")));
            assert!(!inside(), "cleared after an error");
            let panicked = std::panic::catch_unwind(|| coordinate(&file, Access::Write, || -> io::Result<()> { panic!("inside") }));
            assert!(panicked.is_err(), "the panic comes back out");
            assert!(!inside(), "cleared after a panic");
        }
    }
}
