// The widget extension that draws the Live Activity (ADR 026), built by `scripts/live-activity.mjs` into
// `KandoLiveActivity.appex`. The system decides where it shows: the Dynamic Island on a Mac that has one, else the menu bar.
// It reads nothing but the state it is handed; clocks and the ring run by themselves between two updates.

import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct KandoLiveActivityBundle: WidgetBundle {
  var body: some Widget { NowActivityWidget() }
}

/// The app's copy (`nowWindow.*` in `i18n/locales`, held together by `tests/config/live-activity-contract.test.ts`): the
/// app's language, not the system's, so no string catalog.
private struct Copy {
  let pause, resume, done, paused: String
  static let de = Copy(pause: "Pausieren", resume: "Fortsetzen", done: "Als erledigt markieren", paused: "pausiert")
  static let en = Copy(pause: "Pause", resume: "Resume", done: "Mark as done", paused: "paused")
  static func of(_ locale: String) -> Copy { locale == "en" ? en : de }
}

private typealias NowContext = ActivityViewContext<NowAttributes>

private extension ActivityViewContext where Attributes == NowAttributes {
  /// The timebox has run out: said by the app (macOS 27.3 does not redraw at the `staleDate` by itself), or reached since.
  var isOver: Bool {
    guard let box = state.timeBoxSeconds else { return false }
    if !state.running { return state.spentSeconds > box }
    return state.over || isStale || (state.end ?? .distantFuture) <= .now
  }
  var tint: Color { isOver || state.warning ? .nowWarning : .nowPrimary }
}

private extension Color {
  // On the black of the island and the glass of the menu bar: custom-forest-400 and the warning step, a little lighter
  static let nowPrimary = Color(red: 0.42, green: 0.72, blue: 0.50)
  static let nowWarning = Color(red: 0.96, green: 0.65, blue: 0.20)
}

private func clock(_ seconds: Int64) -> String {
  let (h, m, s) = (seconds / 3600, seconds % 3600 / 60, seconds % 60)
  return h > 0 ? String(format: "%lld:%02lld:%02lld", h, m, s) : String(format: "%lld:%02lld", m, s)
}

/// Time left, `+` over the timebox, or time passed without one: the pill's label (`nowView` in `lib/nowWindow.ts`).
private struct NowClock: View {
  let context: NowContext
  var body: some View {
    let state = context.state
    Group {
      if !state.running {
        if let box = state.timeBoxSeconds {
          Text(context.isOver ? "+\(clock(state.spentSeconds - box))" : clock(box - state.spentSeconds))
        } else {
          Text(clock(state.spentSeconds))
        }
      } else if let end = state.end {
        if context.isOver {
          Text("+\(Text(end, style: .timer))")
        } else {
          Text(timerInterval: state.start...end, countsDown: true)
        }
      } else {
        Text(state.start, style: .timer)
      }
    }
    .monospacedDigit()
    .multilineTextAlignment(.trailing)
    .lineLimit(1)
    .foregroundStyle(state.running ? AnyShapeStyle(context.isOver ? Color.nowWarning : .primary) : AnyShapeStyle(.secondary))
  }
}

/// The countdown as a ring: full at the start, empty at the timebox, full in the warning colour over it.
private struct NowRing: View {
  let context: NowContext
  var body: some View {
    let state = context.state
    Group {
      if state.running, !context.isOver, let end = state.end {
        ProgressView(timerInterval: state.start...end, countsDown: true) { EmptyView() } currentValueLabel: { EmptyView() }
          .progressViewStyle(.circular)
      } else if let box = state.timeBoxSeconds, box > 0 {
        ProgressView(value: context.isOver ? 1 : Double(box - state.spentSeconds) / Double(box))
          .progressViewStyle(.circular)
      } else {
        Image(systemName: state.running ? "timer" : "pause.fill")
      }
    }
    .tint(context.tint)
    .foregroundStyle(context.tint)
    .accessibilityHidden(true)
  }
}

private struct NowButtons: View {
  let state: NowAttributes.ContentState
  var body: some View {
    let copy = Copy.of(state.locale)
    HStack(spacing: 8) {
      Button(intent: TogglePauseIntent(taskId: state.taskId)) {
        Label(state.running ? copy.pause : copy.resume, systemImage: state.running ? "pause.fill" : "play.fill")
      }
      Button(intent: DoneIntent(taskId: state.taskId)) { Label(copy.done, systemImage: "checkmark") }
        .tint(.nowPrimary)
      Spacer(minLength: 0)
    }
    .font(.callout.weight(.medium))
    .lineLimit(1)
  }
}

private struct NowTitle: View {
  let state: NowAttributes.ContentState
  var body: some View {
    Text(state.title)
      .font(.headline)
      .lineLimit(2)
      .privacySensitive()
      .accessibilityValue(state.running ? "" : Copy.of(state.locale).paused)
  }
}

struct NowActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: NowAttributes.self) { context in
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 10) {
          NowRing(context: context).frame(width: 24, height: 24)
          NowTitle(state: context.state)
          Spacer(minLength: 8)
          NowClock(context: context).font(.title2.weight(.semibold)).frame(maxWidth: 96, alignment: .trailing)
        }
        NowButtons(state: context.state)
      }
      .padding()
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { NowRing(context: context).frame(width: 28, height: 28) }
        DynamicIslandExpandedRegion(.center) { NowTitle(state: context.state) }
        DynamicIslandExpandedRegion(.trailing) {
          NowClock(context: context).font(.title2.weight(.semibold)).frame(maxWidth: 96, alignment: .trailing)
        }
        DynamicIslandExpandedRegion(.bottom) { NowButtons(state: context.state) }
      } compactLeading: {
        NowRing(context: context).frame(width: 16, height: 16)
      } compactTrailing: {
        // A running clock takes all the width it can get, so it is given one
        NowClock(context: context).font(.callout.weight(.medium)).frame(maxWidth: 52, alignment: .trailing)
      } minimal: {
        NowRing(context: context).frame(width: 16, height: 16)
      }
      .keylineTint(context.tint)
    }
  }
}
