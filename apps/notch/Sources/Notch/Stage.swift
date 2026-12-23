import AppKit
import Lights
import Observation

/// What the notch is doing. Every size and position follows from this and the time, so any frame can be drawn alone.
@MainActor @Observable
final class Stage {
    /// Size of the physical notch, in points.
    let notch: CGSize
    private(set) var player: Player?
    private(set) var openedAt: Date?
    private(set) var closedAt: Date?
    private(set) var live: Live?
    /// When the count last went up, and when the crew died or came back: both are short movements.
    private(set) var litAt = Date.distantPast
    private(set) var turnedAt = Date.distantPast
    private(set) var compactAt = Date.distantPast
    private(set) var isCompact = false
    /// Changes when a movement begins or ends, so frames are drawn only while something moves.
    private(set) var isMoving = false
    @ObservationIgnored private var settling: Task<Void, Never>?

    init(notch: CGSize) { self.notch = notch }

    var isOpen: Bool { openedAt != nil && closedAt == nil }
    var isVisible: Bool { isOpen || isCompact || isMoving }
    var calm: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    func open(_ night: Night) {
        let player = Player(night)
        player.open(calm: calm)
        self.player = player
        openedAt = calm ? .distantPast : .now
        closedAt = nil
        move(for: 1.5)
    }

    func close() {
        guard isOpen else { return }
        player?.hold(at: player?.duration ?? 0)
        closedAt = calm ? .distantPast : .now
        move(for: 0.5)
    }

    func show(_ next: Live) {
        let before = live
        live = next
        if next.caught != before?.caught || next.latest != before?.latest { litAt = .now }
        if (next.phase == .down) != (before?.phase == .down) { turnedAt = .now }
        let compact = next.phase == .working || next.phase == .down
        if compact != isCompact {
            isCompact = compact
            compactAt = .now
        }
        move(for: 1.2)
    }

    private func move(for seconds: Double) {
        isMoving = true
        settling?.cancel()
        settling = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            self?.isMoving = false
        }
    }
}

/// The measures of the open panel. One place, so the window, the hit test and the drawing agree.
struct Plan {
    static let fieldWidth = 644.0
    static let side = 28.0
    static let ear = 74.0
    /// Everything under the field: the sentence, the timeline and the buttons.
    static let below = 162.0
    static let above = 18.0
    /// Room for the tallest field and for the overshoot of the spring.
    static let window = CGSize(width: fieldWidth + 2 * side + 80, height: 460)

    @MainActor
    static func field(_ player: Player) -> CGSize { CGSize(width: fieldWidth, height: fieldWidth * player.field.aspect) }

    @MainActor
    static func open(_ stage: Stage) -> CGSize {
        let field = stage.player.map { field($0).height } ?? 0
        return CGSize(width: fieldWidth + 2 * side, height: stage.notch.height + above + field + below)
    }

    let size: CGSize
    let radius: Double
    /// 0 while the panel is closed, 1 once it is open.
    let openness: Double

    /// The black shape at one moment: notch, live state and open panel are the same shape at different sizes.
    @MainActor
    init(_ stage: Stage, at now: Date) {
        let rest = Plan.compactWidth(stage, at: now), open = Plan.open(stage)
        var wide = 0.0, high = 0.0
        if let openedAt = stage.openedAt {
            let t = now.timeIntervalSince(openedAt)
            wide = spring(t, response: 0.52, damping: 0.78)
            high = spring(t - 0.04, response: 0.58, damping: 0.80)
        }
        if let closedAt = stage.closedAt {
            let left = 1 - spring(now.timeIntervalSince(closedAt), response: 0.42 / 1.6, damping: 1)
            wide *= left
            high *= left
        }
        size = CGSize(
            width: rest + (open.width - rest) * wide,
            height: stage.notch.height + (open.height - stage.notch.height) * high
        )
        radius = 10 + 24 * min(1, max(0, high))
        openness = min(1, max(0, high))
    }

    @MainActor
    private static func compactWidth(_ stage: Stage, at now: Date) -> Double {
        let t = stage.calm ? .infinity : now.timeIntervalSince(stage.compactAt)
        let grown = spring(t, response: 0.52, damping: stage.isCompact ? 0.78 : 1)
        return stage.notch.width + 2 * ear * (stage.isCompact ? grown : 1 - grown)
    }
}
