import Foundation
import Observation

/// Where the replay is. It holds dates, not a running counter: any frame can be worked out from the clock alone.
@MainActor @Observable
public final class Player {
    public let field: Field
    public private(set) var openedAt = Date.distantPast
    /// Play second at `anchor`, or for good when there is no anchor.
    private var base: Double
    private var anchor: Date?
    private var ending: Task<Void, Never>?
    public var show: Night.Outcome?
    public var picked: Int?

    public init(_ night: Night, upright: Bool = false) {
        field = Field(night, upright: upright)
        base = field.reel.duration
    }

    public var duration: Double { field.reel.duration }
    public var isPlaying: Bool { anchor != nil }

    public func moment(at now: Date) -> Moment {
        let run = anchor.map { max(0, now.timeIntervalSince($0)) } ?? 0
        return Moment(play: min(duration, base + run), since: now.timeIntervalSince(openedAt))
    }

    /// Opens with the pour, then plays the night. With `calm` it is simply finished.
    public func open(calm: Bool, now: Date = .now) {
        show = nil
        picked = nil
        if calm || field.night.lights.isEmpty {
            openedAt = .distantPast
            hold(at: duration)
            return
        }
        openedAt = now
        play(from: 0, anchor: now.addingTimeInterval(Reel.intro))
    }

    public func hold(at play: Double) {
        ending?.cancel()
        openedAt = .distantPast
        anchor = nil
        base = min(duration, max(0, play))
    }

    /// The one button: pause, play on, or from the top.
    public func toggle(now: Date = .now) {
        let at = moment(at: now).play
        if isPlaying {
            hold(at: at)
        } else if at >= duration {
            open(calm: false, now: now)
        } else {
            play(from: at, anchor: now)
        }
    }

    public func filter(_ outcome: Night.Outcome) {
        show = show == outcome ? nil : outcome
        if isPlaying { hold(at: duration) }
    }

    private func play(from second: Double, anchor start: Date) {
        base = second
        anchor = start
        ending?.cancel()
        // Stops asking for frames once there is nothing left to move.
        ending = Task { [weak self, duration] in
            try? await Task.sleep(for: .seconds(start.timeIntervalSinceNow + duration - second + 0.1))
            guard !Task.isCancelled else { return }
            self?.hold(at: duration)
        }
    }
}
