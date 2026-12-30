//! Tests for the iOS data folder bookmark of #1338: the resolver is injected (no iOS needed), so the pointer file, the
//! launch read, a stale and a lost bookmark, the "only for the folder picked last" rule and the offloaded-iCloud guard
//! are held on any host. The watcher is stepped by hand (`check_now`).

use super::tests::{initialised, Fixture, FAST};
use super::*;
use crate::ios_folder::Resolved;
use serde_json::json;
use std::sync::Mutex as StdMutex;

type Answer = Arc<StdMutex<Result<Resolved, String>>>;

fn resolver_of(answer: &Answer, calls: &Arc<AtomicUsize>) -> Arc<BookmarkResolver> {
    let answer = Arc::clone(answer);
    let calls = Arc::clone(calls);
    Arc::new(move |_bookmark: &[u8]| {
        calls.fetch_add(1, Ordering::SeqCst);
        answer.lock().unwrap().clone()
    })
}

fn data_file_with(fixture: &Fixture, resolver: Arc<BookmarkResolver>) -> DataFile {
    let events = Arc::clone(&fixture.events);
    DataFile::with_resolver(
        fixture.config.clone(),
        fixture.folder.clone(),
        "9.9.9".into(),
        FAST,
        Box::new(system_clock),
        Arc::new(system_reader),
        resolver,
        Box::new(move |payload| events.lock().unwrap().push(payload.clone())),
    )
}

fn pointer(fixture: &Fixture) -> Value {
    serde_json::from_slice(&fs::read(fixture.config.join(LOCATION_FILE)).unwrap()).unwrap()
}

fn encoded(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// A data file with one task in `folder`, and a pointer to it carrying `bookmark`.
fn picked_folder_on_disk(fixture: &Fixture, folder: &Path, bookmark: &[u8]) {
    let data = initialised(fixture, FAST);
    data.set("tasks-store", json!({ "tasks": [7] })).unwrap();
    data.remember_pick(Picked { folder: folder.to_path_buf(), bookmark: bookmark.to_vec() });
    data.set_location(folder, LocationMode::Move).unwrap();
    drop(data);
}

#[test]
fn an_older_pointer_without_a_bookmark_loads_and_is_rewritten_without_one() {
    let fixture = Fixture::new();
    let data = initialised(&fixture, FAST);
    assert!(pointer(&fixture).get("bookmark").is_none(), "desktop and Android never write a bookmark");
    let target = fixture.other_folder("elsewhere");
    data.set_location(&target, LocationMode::Move).unwrap();
    assert!(pointer(&fixture).get("bookmark").is_none(), "no pick, no bookmark");

    // The pointer an older app wrote: folder and device id only.
    fs::write(fixture.config.join(LOCATION_FILE), json!({ "folder": target, "deviceId": "old" }).to_string()).unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let reloaded = data_file_with(&fixture, resolver_of(&Arc::new(StdMutex::new(Err("unused".into()))), &calls));
    let loaded = reloaded.load();
    assert_eq!(loaded.state.status, Status::Ok);
    assert_eq!(loaded.state.folder, target.to_string_lossy());
    assert_eq!(calls.load(Ordering::SeqCst), 0, "no bookmark, nothing to resolve");
}

#[test]
fn the_bookmark_is_stored_only_with_the_folder_picked_last() {
    let fixture = Fixture::new();
    let data = initialised(&fixture, FAST);
    let picked = fixture.other_folder("picked");
    let other = fixture.other_folder("other");

    data.remember_pick(Picked { folder: picked.clone(), bookmark: b"bookmark-a".to_vec() });
    data.set_location(&other, LocationMode::Move).unwrap();
    assert!(pointer(&fixture).get("bookmark").is_none(), "another folder never takes the pick's bookmark");

    data.remember_pick(Picked { folder: picked.clone(), bookmark: b"bookmark-a".to_vec() });
    data.set_location(&picked, LocationMode::Move).unwrap();
    assert_eq!(pointer(&fixture)["bookmark"], encoded(b"bookmark-a"));
    assert_eq!(pointer(&fixture)["folder"], picked.to_string_lossy().as_ref());

    // The pick is spent: a later switch without a new pick stores none.
    data.set_location(&other, LocationMode::Replace).unwrap();
    assert!(pointer(&fixture).get("bookmark").is_none());
}

#[test]
fn a_pick_inside_the_apps_own_container_stores_no_bookmark() {
    let default = Path::new("/var/mobile/Containers/Data/Application/AAA/Documents");
    let own = Path::new("/var/mobile/Containers/Data/Application/AAA/Documents/Sync");
    let outside = Path::new("/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Kan-do");
    let pick = |folder: &Path| Picked { folder: folder.to_path_buf(), bookmark: b"b".to_vec() };
    assert_eq!(bookmark_for(Some(&pick(own)), own, default), None);
    assert_eq!(bookmark_for(Some(&pick(outside)), outside, default), Some(b"b".to_vec()));
    assert_eq!(bookmark_for(None, outside, default), None);
}

#[test]
fn a_bookmark_is_resolved_before_the_first_read() {
    let fixture = Fixture::new();
    let picked = fixture.other_folder("picked");
    picked_folder_on_disk(&fixture, &picked, b"bookmark-a");

    // The folder was moved meanwhile: the stored path is gone, the bookmark finds it.
    let moved = fixture.other_folder("moved");
    fs::rename(picked.join(FILE_NAME), moved.join(FILE_NAME)).unwrap();
    let answer = Arc::new(StdMutex::new(Ok(Resolved { folder: moved.clone(), fresh: Some(b"bookmark-m".to_vec()), stale: false })));
    let calls = Arc::new(AtomicUsize::new(0));
    let data = data_file_with(&fixture, resolver_of(&answer, &calls));
    let loaded = data.load();
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(loaded.state.status, Status::Ok);
    assert_eq!(loaded.state.folder, moved.to_string_lossy());
    assert_eq!(loaded.envelope.unwrap()["stores"]["tasks-store"]["tasks"][0], 7);
    assert_eq!(pointer(&fixture)["folder"], moved.to_string_lossy().as_ref(), "the pointer follows the folder");
    assert_eq!(pointer(&fixture)["bookmark"], encoded(b"bookmark-m"), "a new path: the bookmark is made again from it");

    data.set("tasks-store", json!({ "tasks": [8] })).unwrap();
    data.flush().unwrap();
    let written: Value = serde_json::from_slice(&fs::read(moved.join(FILE_NAME)).unwrap()).unwrap();
    assert_eq!(written["stores"]["tasks-store"]["tasks"][0], 8, "writes go to the resolved folder");
}

#[test]
fn an_unmoved_fresh_bookmark_leaves_the_pointer_alone() {
    let fixture = Fixture::new();
    let picked = fixture.other_folder("picked");
    picked_folder_on_disk(&fixture, &picked, b"bookmark-a");
    let before = fs::read(fixture.config.join(LOCATION_FILE)).unwrap();

    // Same folder, not stale: the fresh bookmark the resolver always makes is not stored (no pointer write per launch).
    let answer = Arc::new(StdMutex::new(Ok(Resolved { folder: picked.clone(), fresh: Some(b"bookmark-x".to_vec()), stale: false })));
    let data = data_file_with(&fixture, resolver_of(&answer, &Arc::new(AtomicUsize::new(0))));
    assert_eq!(data.load().state.status, Status::Ok);
    assert_eq!(fs::read(fixture.config.join(LOCATION_FILE)).unwrap(), before);
}

#[test]
fn a_stale_bookmark_is_renewed_without_a_prompt() {
    let fixture = Fixture::new();
    let picked = fixture.other_folder("picked");
    picked_folder_on_disk(&fixture, &picked, b"bookmark-a");

    let answer = Arc::new(StdMutex::new(Ok(Resolved { folder: picked.clone(), fresh: Some(b"bookmark-b".to_vec()), stale: true })));
    let data = data_file_with(&fixture, resolver_of(&answer, &Arc::new(AtomicUsize::new(0))));
    assert_eq!(data.load().state.status, Status::Ok);
    assert_eq!(pointer(&fixture)["bookmark"], encoded(b"bookmark-b"));

    // Every later rewrite of the pointer keeps the renewed bookmark.
    fs::remove_file(fixture.config.join(LOCATION_FILE)).unwrap();
    data.set("tasks-store", json!({ "tasks": [9] })).unwrap();
    {
        let mut inner = data.shared.lock();
        inner.location_saved = false;
    }
    data.flush().unwrap();
    assert_eq!(pointer(&fixture)["bookmark"], encoded(b"bookmark-b"));
}

#[test]
fn a_bookmark_that_does_not_resolve_keeps_the_folder_unavailable_until_it_does() {
    let fixture = Fixture::new();
    let picked = fixture.other_folder("picked");
    picked_folder_on_disk(&fixture, &picked, b"bookmark-a");
    let before = fs::read(picked.join(FILE_NAME)).unwrap();

    let answer: Answer = Arc::new(StdMutex::new(Err("The file couldn't be opened.".into())));
    let calls = Arc::new(AtomicUsize::new(0));
    let data = data_file_with(&fixture, resolver_of(&answer, &calls));
    let loaded = data.load();
    assert_eq!(loaded.state.status, Status::FolderUnavailable, "never missing, never the default folder");
    assert_eq!(loaded.state.folder, picked.to_string_lossy());
    assert!(loaded.state.error.as_deref().unwrap().starts_with("folder access:"));
    assert!(!loaded.needs_init && loaded.envelope.is_none());

    // Edits stay in memory; nothing is written while the access is missing, even though the stored path is readable here.
    data.set("tasks-store", json!({ "tasks": [1] })).unwrap();
    assert!(data.flush().is_err());
    assert_eq!(data.check_now().status, Status::FolderUnavailable);
    assert_eq!(fs::read(picked.join(FILE_NAME)).unwrap(), before);
    assert!(calls.load(Ordering::SeqCst) >= 2, "every look tries the bookmark again");

    // The provider is back ("Erneut versuchen"): the bookmark resolves and the folder leaves the unavailable state.
    *answer.lock().unwrap() = Ok(Resolved { folder: picked.clone(), fresh: Some(b"bookmark-a".to_vec()), stale: false });
    let status = data.check_now();
    assert_ne!(status.status, Status::FolderUnavailable);
    assert_eq!(status.folder, picked.to_string_lossy());
    assert!(!status.error.as_deref().unwrap_or_default().starts_with("folder access:"));
    // The edit made while it was away meets the file: the user chooses, as after any folder that came back (ADR 011).
    assert_eq!(status.status, Status::Conflict);
    assert_eq!(status.conflict.as_ref().map(|conflict| conflict.auto_reload), Some(false));
}

#[test]
fn an_offloaded_icloud_file_is_unavailable_not_missing() {
    let fixture = Fixture::new();
    let data = initialised(&fixture, FAST);
    drop(data);
    // iCloud offloaded the file: only its placeholder is left.
    let bytes = fs::read(fixture.file()).unwrap();
    let placeholder = fixture.folder.join(".kan-do-data.json.icloud");
    fs::rename(fixture.file(), &placeholder).unwrap();

    let data = fixture.data_file(FAST);
    let loaded = data.load();
    assert_eq!(loaded.state.status, Status::FolderUnavailable, "never missing-file, so never \"Neu anlegen\"");
    assert!(!loaded.needs_init, "never offered as a fresh start");
    assert!(loaded.state.error.as_deref().unwrap().contains("iCloud"));
    assert_eq!(data.check_now().status, Status::FolderUnavailable, "the watcher agrees");
    assert!(matches!(data.inspect_folder(&fixture.folder), Err(DataError::Unavailable { .. })), "a switch to it waits too");

    // The download lands: the next look loads it.
    fs::write(fixture.file(), &bytes).unwrap();
    fs::remove_file(&placeholder).unwrap();
    let status = data.check_now();
    assert_ne!(status.status, Status::FolderUnavailable);
    assert_ne!(status.status, Status::MissingFile);
}

#[test]
fn the_icloud_placeholder_guard_is_ios_only() {
    // The Mac has nothing that downloads a placeholder: there the guard would keep the folder unavailable for good.
    assert!(guards_placeholders_on("ios", false));
    assert!(guards_placeholders_on("macos", true), "the Mac App Store build asks for the download");
    assert!(!guards_placeholders_on("macos", false));
    assert!(!guards_placeholders_on("android", false));
}

#[test]
fn a_resolver_that_hangs_leaves_load_and_status_free() {
    let fixture = Fixture::new();
    let picked = fixture.other_folder("picked");
    picked_folder_on_disk(&fixture, &picked, b"bookmark-a");

    // A Files provider that never answers (offline iCloud at launch).
    let (release, gate) = std::sync::mpsc::channel::<()>();
    let gate = Arc::new(StdMutex::new(gate));
    let resolver: Arc<BookmarkResolver> = Arc::new(move |_bookmark: &[u8]| {
        let _ = gate.lock().unwrap().recv();
        Err("released".into())
    });
    let data = Arc::new(data_file_with(&fixture, resolver));
    let loading = {
        let data = Arc::clone(&data);
        thread::spawn(move || data.load())
    };
    // The lock is free meanwhile: a status call answers before the load's deadline.
    thread::sleep(Duration::from_millis(100));
    let started = Instant::now();
    let _ = data.status();
    assert!(started.elapsed() < Duration::from_millis(500), "status waited for the resolver");

    let loaded = loading.join().unwrap();
    assert_eq!(loaded.state.status, Status::FolderUnavailable);
    assert!(loaded.state.error.as_deref().unwrap().starts_with("folder access:"));
    let _ = release.send(());
}
