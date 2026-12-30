//! The focus timer as a macOS Live Activity (ADR 026): the Jetzt task in the Dynamic Island, or in the menu bar on a Mac
//! without one. `overlay.rs` asks for it first when the user chose it and falls back to its own pill window when
//! [`show`] answers `false`.
//!
//! ActivityKit has a Swift API only and needs the macOS 27.3 SDK, so `build.rs` compiles `live-activity/Bridge.swift` into
//! a static library when the SDK has it (`cfg(kd_live_activity)`, like ADR 023). Without it (another OS, an older Xcode)
//! [`status`] answers `Unsupported` and nothing is ever shown.

use serde::Serialize;

use crate::overlay::Snapshot;

/// Mirrors `LiveActivityStatus` in `lib/nowWindow.ts` and `StatusCode` in `Bridge.swift`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Available,
    /// Switched off for Kan-do in the system settings.
    Disabled,
    /// An older macOS, or this build has no Live Activity.
    Unsupported,
}

impl Status {
    #[cfg_attr(not(kd_live_activity), allow(dead_code))]
    fn from_code(code: i32) -> Self {
        match code {
            1 => Self::Available,
            2 => Self::Disabled,
            _ => Self::Unsupported,
        }
    }
}

/// What the activity shows. Mirrors `NowAttributes.ContentState` in `live-activity/Shared.swift`, same names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Content {
    pub task_id: String,
    pub title: String,
    pub locale: String,
    pub start_ms: i64,
    pub end_ms: Option<i64>,
    pub spent_seconds: i64,
    pub time_box_seconds: Option<i64>,
    pub running: bool,
    pub warning: bool,
    /// The timebox has run out. macOS does not redraw the activity at its `staleDate`, so the first push after the end must
    /// differ from the one before it (`looks_like`): it is the update that makes the clock count up.
    pub over: bool,
}

/// The share of the timebox above which the time turns to the warning colour (`getTimeboxRingColor`).
const WARNING_PERCENT: i64 = 80;
/// Snapshots carry whole seconds, so the start they imply wobbles; below this it is the same clock.
#[cfg_attr(not(kd_live_activity), allow(dead_code))]
const CLOCK_TOLERANCE_MS: i64 = 1500;

fn whole(value: u64) -> i64 {
    // Far above any real time, far below an overflow in the sums below
    value.min(1 << 50) as i64
}

impl Content {
    pub fn of(snapshot: &Snapshot) -> Self {
        let spent = whole(snapshot.spent_seconds);
        let time_box = snapshot.time_box_seconds.filter(|seconds| *seconds > 0).map(|seconds| whole(seconds.min(1 << 32)));
        let start_ms = whole(snapshot.at) - spent.min(1 << 32) * 1000;
        Self {
            task_id: snapshot.task_id.clone(),
            title: snapshot.title.clone(),
            locale: snapshot.locale.clone(),
            start_ms,
            end_ms: time_box.map(|seconds| start_ms + seconds * 1000),
            spent_seconds: spent,
            time_box_seconds: time_box,
            running: snapshot.running,
            warning: time_box.is_some_and(|seconds| spent.saturating_mul(100) > seconds * WARNING_PERCENT),
            over: time_box.is_some_and(|seconds| spent >= seconds),
        }
    }

    /// Whether `next` would look the same: the system counts a running clock by itself, so the 10 s checkpoint is no
    /// update (macOS limits how often an app may send one).
    #[cfg_attr(not(kd_live_activity), allow(dead_code))]
    pub fn looks_like(&self, next: &Self) -> bool {
        let same_clock = if self.running {
            (self.start_ms - next.start_ms).abs() < CLOCK_TOLERANCE_MS
        } else {
            self.spent_seconds == next.spent_seconds
        };
        same_clock
            && self.task_id == next.task_id
            && self.title == next.title
            && self.locale == next.locale
            && self.time_box_seconds == next.time_box_seconds
            && self.running == next.running
            && self.warning == next.warning
            && self.over == next.over
    }
}

#[cfg(kd_live_activity)]
mod bridge {
    use std::ffi::{c_char, CStr, CString};
    use std::sync::{Mutex, OnceLock};

    use super::{Content, Status};

    extern "C" {
        fn kd_live_status() -> i32;
        fn kd_live_on_action(callback: extern "C" fn(*const c_char, *const c_char));
        fn kd_live_show(json: *const c_char, changed: i32) -> i32;
        fn kd_live_end(wait_ms: i32);
    }

    type OnAction = Box<dyn Fn(&str, &str) + Send + Sync>;
    static ON_ACTION: OnceLock<OnAction> = OnceLock::new();
    /// What the activity shows now; `None` while there is none.
    static SHOWN: Mutex<Option<Content>> = Mutex::new(None);

    extern "C" fn action(kind: *const c_char, task_id: *const c_char) {
        // SAFETY: the bridge passes two NUL-terminated strings that live for this call
        let (kind, task_id) = unsafe { (CStr::from_ptr(kind).to_string_lossy(), CStr::from_ptr(task_id).to_string_lossy()) };
        if let Some(run) = ON_ACTION.get() {
            run(&kind, &task_id);
        }
    }

    pub fn status() -> Status {
        // SAFETY: takes nothing, returns a number
        Status::from_code(unsafe { kd_live_status() })
    }

    pub fn on_action(run: OnAction) {
        if ON_ACTION.set(run).is_ok() {
            // SAFETY: `action` is a plain function and lives as long as the process
            unsafe { kd_live_on_action(action) };
        }
    }

    pub fn show(content: Content) -> bool {
        let mut shown = SHOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let changed = !shown.as_ref().is_some_and(|now| now.looks_like(&content));
        let Some(json) = serde_json::to_string(&content).ok().and_then(|text| CString::new(text).ok()) else { return false };
        // SAFETY: a NUL-terminated string that outlives the call; the bridge copies it
        let ok = unsafe { kd_live_show(json.as_ptr(), changed.into()) } == 1;
        if changed || !ok {
            *shown = ok.then_some(content);
        }
        ok
    }

    pub fn end(wait_ms: i32) {
        *SHOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
        // SAFETY: takes a number, returns nothing
        unsafe { kd_live_end(wait_ms) };
    }
}

#[cfg(not(kd_live_activity))]
mod bridge {
    use super::{Content, Status};

    pub fn status() -> Status {
        Status::Unsupported
    }
    pub fn on_action(_run: Box<dyn Fn(&str, &str) + Send + Sync>) {}
    pub fn show(_content: Content) -> bool {
        false
    }
    pub fn end(_wait_ms: i32) {}
}

pub use bridge::{end, on_action, status};

/// Shows the task as a Live Activity, or updates it. `false`: there is none (not supported, switched off, refused by the
/// system), and the caller shows the pill.
pub fn show(snapshot: &Snapshot) -> bool {
    status() == Status::Available && bridge::show(Content::of(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> Snapshot {
        Snapshot {
            task_id: "a".into(),
            title: "T".into(),
            time_box_seconds: Some(1500),
            spent_seconds: 600,
            at: 1_763_300_000_000,
            running: true,
            locale: "de".into(),
        }
    }

    #[test]
    fn the_clock_starts_where_the_spent_time_began_and_ends_with_the_timebox() {
        let content = Content::of(&snapshot());
        assert_eq!(content.start_ms, 1_763_300_000_000 - 600_000);
        assert_eq!(content.end_ms, Some(1_763_300_000_000 + 900_000));
        assert!(!content.warning);
    }

    #[test]
    fn no_timebox_has_no_end_and_no_warning() {
        for none in [None, Some(0)] {
            let content = Content::of(&Snapshot { time_box_seconds: none, spent_seconds: 90_000, ..snapshot() });
            assert_eq!((content.end_ms, content.time_box_seconds, content.warning), (None, None, false));
        }
    }

    #[test]
    fn warning_starts_above_80_percent() {
        assert!(!Content::of(&Snapshot { spent_seconds: 1200, ..snapshot() }).warning);
        assert!(Content::of(&Snapshot { spent_seconds: 1201, ..snapshot() }).warning);
    }

    #[test]
    fn a_checkpoint_of_the_same_clock_is_no_update() {
        let now = Content::of(&snapshot());
        // ten seconds later, half a second off by rounding
        assert!(now.looks_like(&Content::of(&Snapshot { spent_seconds: 610, at: 1_763_300_010_500, ..snapshot() })));
        // the user corrected the time
        assert!(!now.looks_like(&Content::of(&Snapshot { spent_seconds: 300, ..snapshot() })));
        assert!(!now.looks_like(&Content::of(&Snapshot { running: false, ..snapshot() })));
        assert!(!now.looks_like(&Content::of(&Snapshot { title: "U".into(), ..snapshot() })));
        assert!(!now.looks_like(&Content::of(&Snapshot { time_box_seconds: Some(3000), ..snapshot() })));
    }

    #[test]
    fn the_end_of_the_timebox_is_one_update() {
        let at = |spent_seconds: u64| Content::of(&Snapshot { spent_seconds, at: 1_763_300_000_000 + (spent_seconds - 600) * 1000, ..snapshot() });
        let (before, end, after) = (at(1499), at(1500), at(1510));
        assert_eq!((before.over, end.over), (false, true));
        assert!(before.warning && end.warning);
        assert!(!before.looks_like(&end));
        assert!(end.looks_like(&after));
    }

    #[test]
    fn a_paused_clock_ignores_the_moment_it_was_read() {
        let paused = Snapshot { running: false, ..snapshot() };
        let later = Snapshot { at: paused.at + 60_000, ..paused.clone() };
        assert!(Content::of(&paused).looks_like(&Content::of(&later)));
    }

    #[test]
    fn absurd_numbers_do_not_overflow() {
        let content = Content::of(&Snapshot { time_box_seconds: Some(u64::MAX), spent_seconds: u64::MAX, at: u64::MAX, ..snapshot() });
        assert!(content.end_ms.is_some());
    }

    #[test]
    fn a_test_binary_carries_no_extension_and_shows_nothing() {
        assert_eq!(status(), Status::Unsupported);
        assert!(!show(&snapshot()));
        end(0);
    }

    #[test]
    fn unknown_codes_read_as_unsupported() {
        assert_eq!([1, 2, 3, 0, -1].map(Status::from_code), [Status::Available, Status::Disabled, Status::Unsupported, Status::Unsupported, Status::Unsupported]);
    }
}
