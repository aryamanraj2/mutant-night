import Foundation

/// The night cut to a replay: play seconds on one side, clock time on the other.
/// The same maths as src/report/lights.ts. The tests hold both to the same numbers.
public struct Reel: Equatable, Sendable {
    public struct Pause: Equatable, Sendable {
        public let from, to: Double
        let fromTime, toTime: Double
    }

    public static let intro = 1.7
    static let travel = 9.0, firstPause = 1.4, pause = 0.28, maxPauses = 7.0, cool = 0.4, fade = 0.09

    /// A light that comes on at the very end still gets the time to cool.
    public let duration: Double
    public let start, end: Double
    public let pauses: [Pause]
    /// Play second at which each light comes on, infinity for the ones that never did.
    public let litAt: [Double]
    private let knots: [SIMD2<Double>]

    public init(_ night: Night) {
        let start = seconds(night.start) ?? 0
        let end = max(start, seconds(night.end) ?? 0)
        let down = Reel.downtimes(night, end: end)
        let awake = max(0.001, end - start - down.reduce(0) { $0 + $1.y - $1.x })
        var pauses: [Pause] = []
        var play = 0.0, at = start
        for (i, gap) in down.enumerated() {
            let from = play + (gap.x - at) / awake * Reel.travel
            let to = from + Reel.pauseLength(i, of: down.count)
            pauses.append(Pause(from: from, to: to, fromTime: gap.x, toTime: gap.y))
            (play, at) = (to, gap.y)
        }
        let over = play + (end - at) / awake * Reel.travel
        let knots = [SIMD2(0, start)] + pauses.flatMap { [SIMD2($0.from, $0.fromTime), SIMD2($0.to, $0.toTime)] } + [SIMD2(over, end)]
        self.start = start
        self.end = end
        self.pauses = pauses
        self.knots = knots
        litAt = night.lights.map { light in
            seconds(light.at).map { Reel.along(knots.map { SIMD2($0.y, $0.x) }, $0) } ?? .infinity
        }
        duration = max(over, (litAt.filter(\.isFinite).max() ?? 0) + Reel.cool)
    }

    private static func pauseLength(_ index: Int, of count: Int) -> Double {
        index == 0 ? firstPause : min(pause, (maxPauses - firstPause) / Double(max(1, count - 1)))
    }

    private static func downtimes(_ night: Night, end: Double) -> [SIMD2<Double>] {
        let starts = night.crashes.map { seconds($0.at) ?? end }
        return night.crashes.indices.compactMap { i in
            let limit = i + 1 < starts.count ? starts[i + 1] : end
            let back = min(limit, seconds(night.crashes[i].backAt) ?? limit)
            return starts[i] < end && back >= starts[i] ? SIMD2(starts[i], min(back, end)) : nil
        }
    }

    private static func along(_ points: [SIMD2<Double>], _ x: Double) -> Double {
        var last = points[0]
        for point in points {
            if x <= point.x {
                return point.x == last.x ? point.y : last.y + (max(x, last.x) - last.x) / (point.x - last.x) * (point.y - last.y)
            }
            last = point
        }
        return last.y
    }

    public func time(at play: Double) -> Date { Date(timeIntervalSince1970: Reel.along(knots, play)) }

    public func play(at time: Double) -> Double { Reel.along(knots.map { SIMD2($0.y, $0.x) }, time) }

    /// 0 while the crew works, 1 while it is dead, with a short fade so nothing flashes.
    public func down(at play: Double) -> Double {
        guard let p = pauses.first(where: { play > $0.from && play < $0.to }) else { return 0 }
        return min(1, (play - p.from) / Reel.fade, (p.to - play) / Reel.fade)
    }

    public func crashes(by play: Double) -> (killed: Int, back: Int) {
        (pauses.count { play > $0.from }, pauses.count { play >= $0.to })
    }

    /// 1 the moment a light comes on, 0 once it has cooled.
    static func heat(litAt: Double, play: Double) -> Double {
        play < litAt ? 0 : max(0, 1 - (play - litAt) / cool)
    }

    /// A full night has 11 rows. A short one gets fewer, so its lights keep a sane size.
    static func grid(_ lights: Int) -> (rows: Int, columns: Int) {
        let rows = min(11, max(1, Int((Double(lights) / 4.2).squareRoot().rounded())))
        return (rows, max(12, (lights + rows - 1) / rows))
    }

    /// The same order on a tall screen: still column by column, only fewer and longer columns.
    static func uprightGrid(_ lights: Int) -> (rows: Int, columns: Int) {
        let rows = min(26, max(1, Int((Double(lights) * 1.3).squareRoot().rounded())))
        return (rows, max(8, (lights + rows - 1) / rows))
    }

    /// How far a light has come out of the notch, 0 to 1. The near ones leave first.
    static func pour(since: Double, distance: Double, farthest: Double) -> Double {
        spring(since - 0.12 - distance / max(1, farthest) * 0.5, response: 0.5, damping: 0.86)
    }
}

/// SwiftUI's spring as a function of time, from 0 to 1, so a picture can be drawn for any moment.
public func spring(_ t: Double, response: Double, damping: Double) -> Double {
    if t <= 0 { return 0 }
    if t > 8 * response { return 1 }
    let w = 2 * Double.pi / response
    if damping >= 1 { return 1 - exp(-w * t) * (1 + w * t) }
    let wd = w * (1 - damping * damping).squareRoot()
    return 1 - exp(-damping * w * t) * (cos(wd * t) + damping * w / wd * sin(wd * t))
}

func unit(_ value: Double) -> Double { min(1, max(0, value)) }
