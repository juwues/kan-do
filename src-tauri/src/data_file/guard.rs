//! Guard around the data file (#224, ADR 011): bounded I/O, the change probe that decides between
//! "unchanged", "syncing", "gone", "unreachable" and "changed", and the conflict types the UI shows.
//!
//! Every read of the data folder runs on its own thread with a deadline. A cloud client that is
//! downloading an evicted file can block a read for minutes; the state machine must never wait that long
//! with the lock held, and a late completion must never write.

use std::fs;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, SystemTime};

use serde::Serialize;

use super::backup::{summarise, task_count};
use super::{parse_envelope, sha256_hex, Parsed};

/// Why a bounded I/O call did not produce a value.
#[derive(Debug)]
pub enum IoFailure {
    /// The deadline passed (a cloud file being downloaded, a hung network volume).
    TimedOut,
    Failed(io::Error),
}

impl IoFailure {
    pub fn message(&self) -> String {
        match self {
            IoFailure::TimedOut => "timed out".to_string(),
            IoFailure::Failed(error) => error.to_string(),
        }
    }

    pub fn is_not_found(&self) -> bool {
        matches!(self, IoFailure::Failed(error) if error.kind() == io::ErrorKind::NotFound)
    }

    /// A [`write_guarded`] call found the file other than expected and wrote nothing.
    pub fn is_changed(&self) -> bool {
        matches!(self, IoFailure::Failed(error) if error.kind() == io::ErrorKind::Other && error.to_string() == CHANGED)
    }
}

const CHANGED: &str = "the data file changed underneath";

/// Runs `op` on a helper thread and waits at most `timeout`. The operation receives a flag that is set
/// when the deadline passed; a write must check it right before its commit step (the rename) and give up,
/// so a call that finishes late can never land after the state machine declared the folder unavailable.
pub fn run_timed<T: Send + 'static>(
    timeout: Duration,
    op: impl FnOnce(Arc<AtomicBool>) -> io::Result<T> + Send + 'static,
) -> Result<T, IoFailure> {
    let abandoned = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&abandoned);
    let (sender, receiver) = mpsc::channel();
    thread::Builder::new()
        .name("kan-do-data-io".into())
        .spawn(move || {
            let _ = sender.send(op(flag));
        })
        .map_err(IoFailure::Failed)?;
    match receiver.recv_timeout(timeout) {
        Ok(Ok(value)) => Ok(value),
        // An operation that itself answers "timed out" (the coordinator refusing a file whose earlier coordination is
        // stuck, #1362; a network volume's ETIMEDOUT) is a missed deadline for every caller: folder unavailable.
        Ok(Err(error)) if error.kind() == io::ErrorKind::TimedOut => Err(IoFailure::TimedOut),
        Ok(Err(error)) => Err(IoFailure::Failed(error)),
        Err(_) => {
            abandoned.store(true, Ordering::SeqCst);
            Err(IoFailure::TimedOut)
        }
    }
}

/// Opens `path` for reading. On macOS the file bypasses the unified buffer cache (`F_NOCACHE`): after a
/// sync client replaced the file on the server, smbfs kept serving the old bytes under the new size (or
/// garbage) for minutes, and a read with the flag healed it (#1261). Best effort: a volume that refuses
/// the flag is read the normal way. Harmless on a local APFS volume.
pub(crate) fn open_uncached(path: &Path) -> io::Result<fs::File> {
    let file = fs::File::open(path)?;
    set_nocache(&file);
    Ok(file)
}

/// Sets `F_NOCACHE` on `file`; false when the platform has no such flag or the volume refuses it.
#[cfg(target_os = "macos")]
fn set_nocache(file: &fs::File) -> bool {
    use std::os::fd::AsRawFd;
    // SAFETY: `fcntl` on a descriptor `file` owns; it reads no memory.
    unsafe { libc::fcntl(file.as_raw_fd(), libc::F_NOCACHE, 1) != -1 }
}

#[cfg(not(target_os = "macos"))]
fn set_nocache(_file: &fs::File) -> bool {
    false
}

/// `fs::read` through [`open_uncached`]: the bytes the server holds now, not the ones the OS cached.
/// On iOS the read runs inside a coordinated read, which also has iCloud download an evicted file first (#1362).
pub(crate) fn read_uncached(path: &Path) -> io::Result<Vec<u8>> {
    super::coordinate::read(path, || read_plain(path))
}

fn read_plain(path: &Path) -> io::Result<Vec<u8>> {
    use std::io::Read;
    let mut file = open_uncached(path)?;
    let mut bytes = Vec::new();
    if let Ok(metadata) = file.metadata() {
        bytes.reserve(usize::try_from(metadata.len()).unwrap_or(0));
    }
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// Reads a file with a deadline.
pub fn read_timed(path: &Path, timeout: Duration) -> Result<Vec<u8>, IoFailure> {
    let path = path.to_path_buf();
    run_timed(timeout, move |_| read_uncached(&path))
}

/// `write_atomic` with a deadline; the rename is skipped when the deadline already passed.
pub fn write_timed(path: &Path, bytes: Vec<u8>, timeout: Duration) -> Result<(), IoFailure> {
    let path = path.to_path_buf();
    run_timed(timeout, move |abandoned| {
        super::write_atomic_with(&path, &bytes, || {
            if abandoned.load(Ordering::SeqCst) {
                Err(io::Error::new(io::ErrorKind::TimedOut, "abandoned after the deadline"))
            } else {
                Ok(())
            }
        })
    })
}

/// What a replacing write may find at its target right before it commits.
pub enum Expect {
    /// The target must not exist: a file that reappeared meanwhile was never read.
    Absent,
    /// The target must still hold exactly these bytes (the ones just copied to `backups/`).
    Bytes(Vec<u8>),
}

/// `write_timed` that re-checks the target in the commit step, right before the rename, so a file that
/// appeared or changed since the caller looked is never replaced unread. Narrows the window to the rename.
pub fn write_guarded(path: &Path, bytes: Vec<u8>, expect: Expect, timeout: Duration) -> Result<(), IoFailure> {
    let path = path.to_path_buf();
    run_timed(timeout, move |abandoned| {
        super::write_atomic_with(&path, &bytes, || {
            if abandoned.load(Ordering::SeqCst) {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "abandoned after the deadline"));
            }
            let found = match &expect {
                Expect::Absent => fs::metadata(&path).map(|_| None),
                Expect::Bytes(_) => read_uncached(&path).map(Some),
            };
            match (found, &expect) {
                (Err(error), Expect::Absent) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                (Ok(Some(now)), Expect::Bytes(was)) if now == *was => Ok(()),
                (Err(error), _) if error.kind() != io::ErrorKind::NotFound => Err(error),
                _ => Err(io::Error::other(CHANGED)),
            }
        })
    })
}

/// Size and modification time of the data file: what a cheap `stat` can tell about a change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileStamp {
    pub len: u64,
    pub modified: Option<SystemTime>,
}

impl FileStamp {
    fn of(metadata: &fs::Metadata) -> FileStamp {
        FileStamp { len: metadata.len(), modified: metadata.modified().ok() }
    }
}

fn stat_timed(path: &Path, timeout: Duration) -> Result<FileStamp, IoFailure> {
    let path = path.to_path_buf();
    run_timed(timeout, move |_| fs::metadata(path).map(|metadata| FileStamp::of(&metadata)))
}

/// The stamp of `path` right now, or `None` when it cannot be read quickly.
pub fn stamp_of(path: &Path, timeout: Duration) -> Option<FileStamp> {
    stat_timed(path, timeout).ok()
}

/// What a look at the data file found.
pub enum Probe {
    /// The folder or the file cannot be reached (missing folder, offline volume, permission, timeout).
    Unreachable(String),
    /// The folder is there, the file is not.
    Missing,
    /// Size or mtime moved between two stats `settle` apart: a sync client is still writing.
    Syncing,
    /// Same size and mtime as last time: nothing to read.
    Unchanged,
    /// The file as it is now. `parsed` is `None` when it is not a readable envelope.
    Present { stamp: Option<FileStamp>, hash: String, parsed: Option<Box<Parsed>>, bytes: Vec<u8> },
}

/// Looks at `file`: stat first, hash only when the stamp differs from `last` (or `force_hash`).
pub fn probe(file: &Path, last: Option<FileStamp>, force_hash: bool, timeout: Duration, settle: Duration) -> Probe {
    let Some(folder) = file.parent() else { return Probe::Unreachable("path has no parent".into()) };
    if let Err(failure) = stat_timed(folder, timeout) {
        return Probe::Unreachable(failure.message());
    }
    let stamp = match stat_timed(file, timeout) {
        Ok(stamp) => stamp,
        Err(failure) if failure.is_not_found() => {
            return match super::offloaded(file) {
                Some(reason) => Probe::Unreachable(reason),
                None => Probe::Missing,
            };
        }
        Err(failure) => return Probe::Unreachable(failure.message()),
    };
    if !force_hash && last == Some(stamp) {
        return Probe::Unchanged;
    }
    if !settle.is_zero() {
        thread::sleep(settle);
        match stat_timed(file, timeout) {
            Ok(again) if again == stamp => {}
            Ok(_) => return Probe::Syncing,
            Err(failure) if failure.is_not_found() => return Probe::Missing,
            Err(failure) => return Probe::Unreachable(failure.message()),
        }
    }
    match read_timed(file, timeout) {
        Ok(bytes) => Probe::Present {
            stamp: Some(stamp),
            hash: sha256_hex(&bytes),
            parsed: parse_envelope(&bytes).map(Box::new),
            bytes,
        },
        Err(failure) if failure.is_not_found() => Probe::Missing,
        Err(failure) => Probe::Unreachable(failure.message()),
    }
}

/// The other side of a conflict: what the file on disk says about itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TheirVersion {
    /// False when the file on disk does not parse (a half-synced file): it cannot be loaded.
    pub readable: bool,
    pub written_at: Option<String>,
    pub written_by: Option<String>,
    pub task_count: Option<usize>,
    pub schema_version: Option<u64>,
}

impl TheirVersion {
    pub fn from_parsed(parsed: Option<&Parsed>) -> TheirVersion {
        match parsed.map(summarise) {
            Some(summary) => TheirVersion {
                readable: true,
                written_at: Some(summary.written_at),
                written_by: Some(summary.written_by),
                task_count: summary.task_count,
                schema_version: Some(summary.schema_version),
            },
            None => TheirVersion { readable: false, written_at: None, written_by: None, task_count: None, schema_version: None },
        }
    }
}

/// Stored while the status is `conflict`. It follows the file on disk: the watcher refreshes it, and
/// "Diese Version behalten" only acts on the version it describes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConflictState {
    pub theirs: TheirVersion,
    /// SHA-256 and stamp of the file `theirs` was read from; what the next look compares against.
    pub hash: Option<String>,
    pub stamp: Option<FileStamp>,
    /// The file appeared after a launch that could not read it: with no edits of mine the window
    /// reloads on its own.
    pub after_launch: bool,
    /// Whether their file builds on the version this process last read or wrote (#1278, its `lineage`): `Some(false)`
    /// means mine holds something theirs lacks; `None` that it cannot be told (no lineage, unreadable).
    pub holds_mine: Option<bool>,
}

/// The `conflict` field of the status payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInfo {
    pub theirs: TheirVersion,
    /// This app holds edits that are not in the file.
    pub local_changes: bool,
    /// Their file was written without the version this app last saved (#1278): mine is worth keeping, edits or not.
    pub theirs_lacks_mine: bool,
    pub mine_task_count: Option<usize>,
    /// Reload without asking: the file came back after a launch without data and nothing was edited.
    pub auto_reload: bool,
}

impl ConflictInfo {
    pub fn new(
        state: &ConflictState,
        local_changes: bool,
        theirs_lacks_mine: bool,
        stores: &serde_json::Map<String, serde_json::Value>,
    ) -> ConflictInfo {
        ConflictInfo {
            theirs: state.theirs.clone(),
            local_changes,
            theirs_lacks_mine,
            mine_task_count: task_count(stores),
            auto_reload: state.after_launch && !local_changes && !theirs_lacks_mine,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("kando-guard-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_operation_that_answers_timed_out_reads_as_the_deadline() {
        // The coordinator refuses a file whose earlier coordination is stuck as `TimedOut` (#1362): every caller then
        // treats it like a missed deadline (folder unavailable), not as a plain I/O error.
        let refused = run_timed(Duration::from_secs(5), |_| Err::<(), _>(io::Error::new(io::ErrorKind::TimedOut, "stuck")));
        assert!(matches!(refused, Err(IoFailure::TimedOut)));
        let failed = run_timed(Duration::from_secs(5), |_| Err::<(), _>(io::Error::other("denied")));
        assert!(matches!(failed, Err(IoFailure::Failed(_))));
    }

    #[test]
    fn an_uncached_read_returns_the_same_bytes_as_a_plain_read() {
        let dir = scratch("same");
        let path = dir.join("data.json");
        let bytes: Vec<u8> = (0..200_000u32).map(|n| (n % 251) as u8).collect();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(read_uncached(&path).unwrap(), bytes);
        assert_eq!(read_timed(&path, Duration::from_secs(5)).unwrap(), bytes);
        fs::write(&path, b"").unwrap();
        assert_eq!(read_uncached(&path).unwrap(), b"", "an empty file reads empty");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_uncached_read_reports_the_same_errors_as_a_plain_read() {
        let dir = scratch("errors");
        let missing = read_uncached(&dir.join("absent.json")).unwrap_err();
        assert_eq!(missing.kind(), io::ErrorKind::NotFound);
        let directory = read_uncached(&dir).unwrap_err();
        assert_eq!(directory.kind(), fs::read(&dir).unwrap_err().kind(), "a directory is a file problem, as before");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn on_macos_the_buffer_cache_flag_is_accepted_on_a_local_volume() {
        let dir = scratch("nocache");
        let path = dir.join("data.json");
        fs::write(&path, b"x").unwrap();
        assert!(set_nocache(&fs::File::open(&path).unwrap()), "F_NOCACHE is harmless on a local volume");
        let _ = fs::remove_dir_all(&dir);
    }
}
