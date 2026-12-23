import ActivityKit
import Lights
import SwiftUI
import WidgetKit

@main
struct NightWidgets: WidgetBundle {
    var body: some Widget { NightLiveActivity() }
}

/// Last night, finished: the field and the sentence on the Lock Screen, the count in the Dynamic Island.
struct NightLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NightActivity.self) { context in
            Finished(glance: context.state)
                .padding(18)
                .activityBackgroundTint(.black)
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) { Finished(glance: context.state, tight: true).padding(.horizontal, 16) }
            } compactLeading: {
                Dots(glance: context.state)
            } compactTrailing: {
                Count(glance: context.state)
            } minimal: {
                Count(glance: context.state)
            }
        }
    }
}

private struct Finished: View {
    let glance: Glance
    /// The island gives 160 points of height, so the sentence is smaller there and the field keeps its width.
    var tight = false

    var body: some View {
        VStack(alignment: .leading, spacing: tight ? 8 : 12) {
            FieldStill(glance.outcomes)
            HStack(alignment: .firstTextBaseline) {
                Text(glance.lastLine).font(.system(size: tight ? 16 : 20, weight: .semibold)).tracking(-0.3).lineLimit(1).minimumScaleFactor(0.7)
                Spacer()
                Text(glance.demo ? "demo" : glance.until).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color(white: 0.65))
            }
            .monospacedDigit()
        }
        .foregroundStyle(.white)
    }
}

/// Three lights, one of each kind there is.
private struct Dots: View {
    let glance: Glance

    var body: some View {
        HStack(spacing: 4) {
            ForEach([Night.Outcome.caught, .needsYou, .open].filter(glance.outcomes.contains), id: \.self) { outcome in
                Circle().fill(outcome == .open ? Color(white: 0.38) : outcome.color).frame(width: 7, height: 7)
            }
        }
        .padding(.leading, 4)
    }
}

private struct Count: View {
    let glance: Glance

    var body: some View {
        Text("\(glance.caught)").font(.system(size: 15, weight: .semibold)).monospacedDigit().foregroundStyle(.white)
            .accessibilityLabel("\(glance.caught) caught")
    }
}
