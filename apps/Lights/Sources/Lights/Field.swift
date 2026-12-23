import SwiftUI

/// Red, green and blue from 0 to 1, so two of them can be mixed.
typealias Ink = SIMD3<Double>

extension Ink {
    static let caught = Ink(1, 1, 1), warm = Ink(1, 0.77, 0.44)
    static let amber = Ink(1, 0.67, 0.18), hotAmber = Ink(1, 0.89, 0.69)
    static let dark = Ink(0.19, 0.19, 0.205), grey = Ink(0.59, 0.59, 0.61)

    func mixed(with other: Ink, _ amount: Double) -> Ink { self + (other - self) * amount }
    var color: Color { Color(.sRGB, red: x, green: y, blue: z) }
}

extension Night.Outcome {
    var ink: Ink {
        switch self {
        case .caught: .caught
        case .needsYou: .amber
        case .open: .dark
        }
    }

    /// Warm the moment it comes on, its own colour once it has cooled.
    func lit(_ heat: Double) -> Ink { ink.mixed(with: self == .caught ? .warm : .hotAmber, heat) }

    public var color: Color { ink.color }
}

/// One moment of the night. The whole picture follows from it, so scrubbing backwards costs nothing.
public struct Moment: Equatable, Sendable {
    /// Seconds into the replay.
    public var play: Double
    /// Seconds since the panel opened.
    public var since: Double

    public init(play: Double, since: Double = .infinity) {
        self.play = play
        self.since = since
    }
}

/// The lights, laid out column by column in a rectangle.
public struct Field: Sendable {
    public let night: Night
    public let reel: Reel
    public let rows, columns: Int

    public init(_ night: Night, upright: Bool = false) {
        self.night = night
        reel = Reel(night)
        (rows, columns) = upright ? Reel.uprightGrid(night.lights.count) : Reel.grid(night.lights.count)
    }

    public var finished: Moment { Moment(play: reel.duration) }

    /// Height over width.
    public var aspect: Double { Double(rows) / Double(columns) }

    public func spot(_ index: Int, in rect: CGRect) -> CGPoint {
        let pitch = rect.width / Double(columns)
        return CGPoint(
            x: rect.minX + (Double(index / rows) + 0.5) * pitch,
            y: rect.minY + (Double(index % rows) + 0.5) * pitch
        )
    }

    /// The nearest light, so nobody has to hit a small dot.
    public func light(at point: CGPoint, in rect: CGRect) -> Int? {
        let pitch = rect.width / Double(columns)
        guard rect.insetBy(dx: -pitch / 2, dy: -pitch / 2).contains(point), !night.lights.isEmpty else { return nil }
        let column = min(columns - 1, max(0, Int((point.x - rect.minX) / pitch)))
        let row = min(rows - 1, max(0, Int((point.y - rect.minY) / pitch)))
        return min(night.lights.count - 1, column * rows + row)
    }

    public func caught(at play: Double) -> Int {
        zip(night.lights, reel.litAt).count { $0.outcome == .caught && play >= $1 }
    }

    /// Draws the field for one moment. `mouth` is where the lights come from: the notch, or the island.
    public func draw(
        in context: inout GraphicsContext, rect: CGRect, mouth: CGPoint, moment: Moment,
        show: Night.Outcome? = nil, picked: Int? = nil
    ) {
        let radius = rect.width / Double(columns) * 0.31
        let down = reel.down(at: moment.play)
        let pouring = moment.since < Reel.intro
        let farthest = max(hypot(rect.minX - mouth.x, rect.maxY - mouth.y), hypot(rect.maxX - mouth.x, rect.maxY - mouth.y))
        for i in night.lights.indices {
            var center = spot(i, in: rect)
            var landed = 1.0, size = 1.0
            if pouring {
                let distance = hypot(center.x - mouth.x, center.y - mouth.y)
                let out = Reel.pour(since: moment.since, distance: distance, farthest: farthest)
                if out < 0.04 { continue }
                center = CGPoint(x: mouth.x + (center.x - mouth.x) * out, y: mouth.y + (center.y - mouth.y) * out)
                size = 0.35 + 0.65 * unit(out) // small in the notch, so they leave it as lights and not as a lump
                landed = unit((moment.since - 0.55 - distance / farthest * 0.5) / 0.6)
            }
            let outcome = night.lights[i].outcome
            let lit = moment.play >= reel.litAt[i]
            let heat = Reel.heat(litAt: reel.litAt[i], play: moment.play)
            let ink = lit
                ? outcome.lit(heat)
                : Ink.grey.mixed(with: .dark, show == .open ? 0 : landed)
            Self.drawDot(
                in: &context, at: center, radius: radius * size * (picked == i ? 1.4 : 1), ink: ink, heat: heat,
                hollow: lit ? down : 0, opacity: show != nil && show != outcome ? 0.14 : 1
            )
        }
    }

    /// One light. Hollow is 1 while the crew is dead: only the outline is left.
    static func drawDot(
        in context: inout GraphicsContext, at center: CGPoint, radius: Double, ink: Ink, heat: Double, hollow: Double, opacity: Double = 1
    ) {
        let r = radius * (1 + 0.35 * heat)
        let path = Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r))
        if hollow < 1 {
            context.fill(path, with: .color(ink.color.opacity(opacity * (1 - hollow))))
        }
        if hollow > 0 {
            context.stroke(path, with: .color(ink.color.opacity(opacity * 0.75 * hollow)), lineWidth: max(1, radius * 0.28))
        }
    }

    /// One lit light on its own, for the small live state.
    public static func drawDot(
        in context: inout GraphicsContext, at center: CGPoint, radius: Double, outcome: Night.Outcome, heat: Double, hollow: Double
    ) {
        drawDot(in: &context, at: center, radius: radius, ink: outcome.lit(heat), heat: heat, hollow: hollow)
    }
}

/// The finished field as a still picture, for places that cannot animate. It needs one letter per light and no more.
public struct FieldStill: View {
    let outcomes: [Night.Outcome]

    public init(_ outcomes: [Night.Outcome]) { self.outcomes = outcomes }

    public var body: some View {
        let (rows, columns) = Reel.grid(outcomes.count)
        Canvas { context, size in
            let pitch = size.width / Double(columns)
            for (i, outcome) in outcomes.enumerated() {
                let at = CGPoint(x: (Double(i / rows) + 0.5) * pitch, y: (Double(i % rows) + 0.5) * pitch)
                Field.drawDot(in: &context, at: at, radius: pitch * 0.31, outcome: outcome, heat: 0, hollow: 0)
            }
        }
        .aspectRatio(Double(columns) / Double(rows), contentMode: .fit)
    }
}
