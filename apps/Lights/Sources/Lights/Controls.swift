import SwiftUI

public struct Pill: ButtonStyle {
    let isOn: Bool
    let minWidth: CGFloat?

    public init(isOn: Bool, minWidth: CGFloat? = nil) {
        self.isOn = isOn
        self.minWidth = minWidth
    }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(isOn ? .black : Color(white: 0.91))
            .padding(.horizontal, 13)
            .frame(minWidth: minWidth, minHeight: 30)
            .background(isOn ? .white : Color(white: configuration.isPressed ? 0.2 : 0.11), in: .capsule)
            .contentShape(.capsule)
    }
}

/// The night from start to end, with a mark for every crash. Drag it anywhere.
public struct NightTimeline: View {
    let player: Player
    let moment: Moment

    public init(player: Player, moment: Moment) {
        self.player = player
        self.moment = moment
    }

    private static let inset = 7.0

    public var body: some View {
        let reel = player.field.reel
        GeometryReader { box in
            let width = box.size.width - 2 * Self.inset
            let x = { (play: Double) in Self.inset + play / max(reel.duration, 0.001) * width }
            Canvas { context, size in
                context.fill(Path(CGRect(x: Self.inset, y: 10, width: width, height: 2)), with: .color(Color(white: 0.28)))
                for p in reel.pauses {
                    context.fill(Path(CGRect(x: x((p.from + p.to) / 2) - 0.5, y: 6, width: 1, height: 10)), with: .color(Color(white: 0.56)))
                }
                for (i, hour) in hours.enumerated() {
                    let label = context.resolve(Text(player.field.night.clock(hour)).font(.system(size: 11)).monospacedDigit().foregroundStyle(Color(white: 0.6)))
                    let anchor: UnitPoint = i == 0 ? .leading : i == hours.count - 1 ? .trailing : .center
                    let at = i == 0 ? 0 : i == hours.count - 1 ? size.width : x(reel.play(at: hour.timeIntervalSince1970))
                    context.draw(label, at: CGPoint(x: at, y: 29), anchor: anchor)
                }
                context.fill(Path(ellipseIn: CGRect(x: x(moment.play) - 7, y: 4, width: 14, height: 14)), with: .color(.white))
            }
            .contentShape(.rect)
            .gesture(DragGesture(minimumDistance: 0).onChanged { drag in
                player.hold(at: (drag.location.x - Self.inset) / width * reel.duration)
            })
        }
        .accessibilityElement()
        .accessibilityLabel("Time of the night")
        .accessibilityValue(player.field.night.clock(reel.time(at: moment.play)))
        .accessibilityAdjustableAction { direction in
            player.hold(at: moment.play + (direction == .increment ? 1 : -1) * reel.duration / 20)
        }
    }

    /// Start, full hours, end.
    private var hours: [Date] {
        let reel = player.field.reel
        let start = reel.time(at: 0), end = reel.time(at: reel.duration)
        let step = end.timeIntervalSince(start) < 7200 ? 900.0 : 3600.0
        // Half-hour time zones: the full hour is the one on the wall, not in UTC.
        let zone = Double(TimeZone(identifier: player.field.night.timeZone)?.secondsFromGMT(for: start) ?? 0)
        let first = ((start.timeIntervalSince1970 + zone) / step).rounded(.up) * step - zone
        let between = stride(from: first, to: end.timeIntervalSince1970, by: step)
            .filter { $0 - start.timeIntervalSince1970 > step / 3 && end.timeIntervalSince1970 - $0 > step / 3 }
        let every = max(1, Int((Double(between.count) / 7).rounded(.up)))
        return [start] + between.enumerated().filter { $0.offset % every == 0 }.map { Date(timeIntervalSince1970: $0.element) } + [end]
    }
}

/// The three filters: caught, needs you, still open.
public struct Filters: View {
    let player: Player

    public init(player: Player) { self.player = player }

    public var body: some View {
        let counts = player.field.night.counts
        HStack(spacing: 8) {
            button(.caught, "\(counts.caught) caught")
            button(.needsYou, counts.needsYou == 1 ? "1 needs you" : "\(counts.needsYou) need you")
            button(.open, "\(counts.open) still open")
        }
    }

    private func button(_ outcome: Night.Outcome, _ text: String) -> some View {
        Button { player.filter(outcome) } label: {
            HStack(spacing: 7) {
                Circle().fill(outcome == .open ? Color(white: 0.38) : outcome.color).frame(width: 8, height: 8)
                Text(text)
            }
        }
        .buttonStyle(Pill(isOn: player.show == outcome))
        .accessibilityAddTraits(player.show == outcome ? .isSelected : [])
    }
}

/// What the lights say at one moment, in the words of the page.
public struct Caption {
    public let clock, crashes, headline, button: String

    @MainActor
    public init(_ player: Player, _ moment: Moment) {
        let field = player.field, reel = field.reel
        let isDone = !player.isPlaying && moment.play >= reel.duration
        let (killed, back) = reel.crashes(by: moment.play)
        clock = field.night.clock(reel.time(at: moment.play))
        crashes = killed == 0 ? "" : "Killed \(killed)×, back \(back)×"
        button = player.isPlaying ? "Pause" : isDone ? "Replay" : "Play"
        headline = if isDone {
            field.night.lastLine
        } else if moment.since < Reel.intro {
            "\(field.night.lights.count.formatted()) bugs got past the old tests."
        } else if let first = reel.pauses.first, moment.play > first.from, moment.play < first.to {
            "The crew was just killed."
        } else {
            "\(field.caught(at: moment.play)) caught"
        }
    }
}
