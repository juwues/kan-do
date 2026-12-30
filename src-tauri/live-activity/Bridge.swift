// The app's side of the Live Activity (ADR 026), compiled by `build.rs` into a static library. Rust calls the C functions
// below (`src/live_activity.rs`); every use of ActivityKit sits behind `#available(macOS 27.3, *)` and the frameworks are
// weak-linked, so the app still starts on an older macOS.

import ActivityKit
import Foundation

public typealias KdLiveAction = @convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>) -> Void

/// Answers of `kd_live_status`. Mirrors `Status` in `src/live_activity.rs`.
private enum StatusCode: Int32 {
  case available = 1
  /// The user switched Live Activities off for Kan-do in the system settings.
  case disabled = 2
  case unsupported = 3
}

/// The one activity of the app. ActivityKit's updates are async: they run one after the other through `queue`, so an older
/// state never overwrites a newer one.
@available(macOS 27.3, *)
private final class Presenter: @unchecked Sendable {
  static let shared = Presenter()
  private let lock = NSLock()
  private var current: Activity<NowAttributes>?
  private var shownTask = ""
  private var queue: Task<Void, Never>?
  /// Waits for the end of the timebox.
  private var overtime: Task<Void, Never>?

  private func enqueue(_ work: @escaping @Sendable () async -> Void) {
    let before = queue
    queue = Task.detached {
      await before?.value
      await work()
    }
  }

  func show(_ state: NowAttributes.ContentState, changed: Bool) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    // The system may redraw the activity as stale at the end of the timebox; macOS 27.3 does not, see `updateAtEnd`
    let content = ActivityContent(state: state, staleDate: state.running ? state.end : nil)
    if let activity = current {
      switch activity.activityState {
      case .dismissed where shownTask == state.taskId:
        // The user put it away: it stays away until the next task, and no pill takes its place
        return true
      case .dismissed, .ended:
        // Another task, or the system's time limit
        current = nil
      default:
        shownTask = state.taskId
        if changed {
          enqueue { await activity.update(content) }
          updateAtEnd(activity, state)
        }
        return true
      }
    }
    endAll()
    do {
      let activity = try Activity.request(attributes: NowAttributes(), content: content, pushType: nil)
      current = activity
      updateAtEnd(activity, state)
      shownTask = state.taskId
      return true
    } catch {
      NSLog("kan-do: live activity not started: %@", String(describing: error))
      return false
    }
  }

  /// At the end of the timebox the activity is told that it is over. Not left to the main window: macOS suspends its web
  /// view after some minutes in the background, and no push comes from it then. Called with the lock held.
  private func updateAtEnd(_ activity: Activity<NowAttributes>, _ state: NowAttributes.ContentState) {
    overtime?.cancel()
    overtime = nil
    guard state.running, !state.over, let end = state.end else { return }
    overtime = Task.detached { [self] in
      try? await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
      lock.withLock {
        // Cancelled under the same lock: a newer state always wins
        guard !Task.isCancelled else { return }
        var over = state
        over.over = true
        let content = ActivityContent(state: over, staleDate: end)
        enqueue { await activity.update(content) }
      }
    }
  }

  func end() -> Task<Void, Never>? {
    lock.lock()
    defer { lock.unlock() }
    overtime?.cancel()
    overtime = nil
    current = nil
    shownTask = ""
    endAll()
    return queue
  }

  /// Also those a crashed run left behind.
  private func endAll() {
    let left = Activity<NowAttributes>.activities
    guard !left.isEmpty else { return }
    enqueue { for activity in left { await activity.end(nil, dismissalPolicy: .immediate) } }
  }
}

/// Whether this app can show a Live Activity now: the OS has them, the app bundle carries the extension that draws them
/// (a `tauri dev` binary and a build without the SDK do not), and the user has not switched them off.
@_cdecl("kd_live_status")
public func kd_live_status() -> Int32 {
  guard #available(macOS 27.3, *),
    let extensions = Bundle.main.builtInPlugInsURL,
    FileManager.default.fileExists(atPath: extensions.appendingPathComponent("KandoLiveActivity.appex").path)
  else { return StatusCode.unsupported.rawValue }
  return (ActivityAuthorizationInfo().areActivitiesEnabled ? StatusCode.available : .disabled).rawValue
}

/// Where the activity's buttons go. The callback may run on any thread.
@_cdecl("kd_live_on_action")
public func kd_live_on_action(_ callback: @escaping KdLiveAction) {
  NowActionHandler.run = { kind, taskId in
    kind.withCString { kind in taskId.withCString { taskId in callback(kind, taskId) } }
  }
}

/// Starts or updates the activity. `json` is a `ContentState`; with `changed` 0 it looks like the last one, so an activity
/// that is up gets no update, and one the system ended (its time limit) starts again. 1 when it is shown (or the user put
/// it away), else 0.
@_cdecl("kd_live_show")
public func kd_live_show(_ json: UnsafePointer<CChar>, _ changed: Int32) -> Int32 {
  guard #available(macOS 27.3, *),
    let state = try? JSONDecoder().decode(NowAttributes.ContentState.self, from: Data(String(cString: json).utf8))
  else { return 0 }
  return Presenter.shared.show(state, changed: changed != 0) ? 1 : 0
}

/// Ends the activity. With `waitMs` it waits that long for the system to take it away (the app is quitting).
@_cdecl("kd_live_end")
public func kd_live_end(_ waitMs: Int32) {
  guard #available(macOS 27.3, *), let pending = Presenter.shared.end(), waitMs > 0 else { return }
  let done = DispatchSemaphore(value: 0)
  Task.detached {
    await pending.value
    done.signal()
  }
  _ = done.wait(timeout: .now() + .milliseconds(Int(waitMs)))
}
