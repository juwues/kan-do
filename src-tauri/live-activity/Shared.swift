// The focus timer's Live Activity (ADR 026): what the app and the widget extension share. This file is compiled into
// both, under the same module name (`KandoLiveActivity`): ActivityKit matches the attributes by type, and the App Intents
// metadata of the extension is valid for the app only because both name the intents alike.

import ActivityKit
import AppIntents
import Foundation

@available(macOS 27.3, *)
struct NowAttributes: ActivityAttributes {
  /// The Jetzt task as the activity shows it. Written by `src-tauri/src/live_activity.rs` (`Content`), same names.
  struct ContentState: Codable, Hashable {
    var taskId: String
    var title: String
    /// `de` or `en`: the app's language, which may differ from the system's.
    var locale: String
    /// Epoch milliseconds at which the task would have started had it run without a break; the clock counts from here.
    var startMs: Int64
    /// Epoch milliseconds at which the timebox runs out; none without a timebox.
    var endMs: Int64?
    /// What the clock shows while paused.
    var spentSeconds: Int64
    var timeBoxSeconds: Int64?
    var running: Bool
    /// More than 80 % of the timebox is spent (the app's warning colour).
    var warning: Bool
    /// The timebox has run out.
    var over: Bool

    var start: Date { Date(timeIntervalSince1970: Double(startMs) / 1000) }
    var end: Date? { endMs.map { Date(timeIntervalSince1970: Double($0) / 1000) } }
  }
}

/// Set by the app (`Bridge.swift`); never set in the extension.
enum NowActionHandler {
  nonisolated(unsafe) static var run: ((_ kind: String, _ taskId: String) -> Void)?
}

// `LiveActivityIntent`: the system runs `perform()` in the app's process, not in the extension, and without bringing the
// app forward. The kinds are `OVERLAY_ACTIONS` of `overlay.rs`.

@available(macOS 27.3, *)
struct TogglePauseIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Pause or resume the focus timer"
  static let isDiscoverable = false
  @Parameter(title: "Task") var taskId: String
  init() {}
  init(taskId: String) { self.taskId = taskId }
  func perform() async throws -> some IntentResult {
    NowActionHandler.run?("toggle-pause", taskId)
    return .result()
  }
}

@available(macOS 27.3, *)
struct DoneIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Mark the task as done"
  static let isDiscoverable = false
  @Parameter(title: "Task") var taskId: String
  init() {}
  init(taskId: String) { self.taskId = taskId }
  func perform() async throws -> some IntentResult {
    NowActionHandler.run?("done", taskId)
    return .result()
  }
}
