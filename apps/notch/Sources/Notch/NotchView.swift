import Lights
import SwiftUI

struct NotchView: View {
    let stage: Stage
    let actions: Actions

    struct Actions {
        var openLink: (URL) -> Void
        var close: () -> Void
    }

    private var isStill: Bool { !stage.isMoving && stage.player?.isPlaying != true && stage.live?.phase != .down }

    var body: some View {
        TimelineView(.animation(paused: isStill)) { timeline in
            let now = isStill ? Date.now : timeline.date
            let plan = Plan(stage, at: now), open = Plan.open(stage)
            ZStack(alignment: .top) {
                NotchShape(radius: plan.radius)
                    .fill(.black)
                    .frame(width: plan.size.width, height: plan.size.height)
                if stage.closedAt == nil, let player = stage.player {
                    PanelView(player: player, stage: stage, now: now, actions: actions)
                        .frame(width: open.width, height: open.height, alignment: .top)
                        .mask(alignment: .top) {
                            NotchShape(radius: plan.radius).frame(width: plan.size.width, height: plan.size.height)
                        }
                } else if let live = stage.live {
                    LiveView(live: live, stage: stage, now: now)
                        .frame(width: stage.notch.width + 2 * Plan.ear, height: stage.notch.height)
                        .mask { Rectangle().frame(width: plan.size.width) }
                        .opacity(stage.closedAt.map { min(1, max(0, now.timeIntervalSince($0) * 3 - 0.8)) } ?? 1)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .ignoresSafeArea()
        .environment(\.colorScheme, .dark)
    }
}

/// During a shift: the newest lights on the left of the notch, the count on the right.
struct LiveView: View {
    let live: Live
    let stage: Stage
    let now: Date

    private static let slots = 6
    private static let pitch = 9.5

    var body: some View {
        HStack(spacing: 0) {
            Canvas { context, size in draw(in: &context, size: size) }
                .frame(width: Plan.ear)
            Color.clear.frame(width: stage.notch.width)
            count
                .font(.system(size: 13, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 8)
                .foregroundStyle(live.phase == .down ? Color(white: 0.65) : .white)
                .frame(width: Plan.ear)
        }
        .accessibilityElement()
        .accessibilityLabel(live.phase == .down ? "The crew is down" : "\(live.caught) caught")
    }

    private var count: Text {
        if live.phase == .down, let since = live.downDate {
            let gone = max(0, Int(now.timeIntervalSince(since)))
            return labelled("\(gone / 60):" + String(format: "%02d", gone % 60))
        }
        return labelled("\(live.caught)")
    }

    private func labelled(_ value: String) -> Text {
        live.demo ? Text("\(Text("demo").foregroundStyle(Color(white: 0.55))) \(value)") : Text(value)
    }

    private func draw(in context: inout GraphicsContext, size: CGSize) {
        let slide = stage.calm ? 1 : spring(now.timeIntervalSince(stage.litAt), response: 0.4, damping: 0.86)
        let turned = min(1, now.timeIntervalSince(stage.turnedAt) / 0.09)
        let hollow = live.phase == .down ? turned : 1 - turned
        let first = Self.slots - live.latest.count
        let left = (size.width - Double(Self.slots - 1) * Self.pitch) / 2 + 3
        for (i, outcome) in live.latest.enumerated() {
            let isNew = i == live.latest.count - 1
            let x = left + (Double(first + i) + (isNew ? 0 : 1 - slide)) * Self.pitch
            let heat = isNew ? max(0, 1 - now.timeIntervalSince(stage.litAt) / 0.4) : 0
            Field.drawDot(in: &context, at: CGPoint(x: x, y: size.height / 2), radius: 2.9 * (isNew ? slide : 1), outcome: outcome, heat: heat, hollow: hollow)
        }
    }
}
