import Foundation

/// The finished night for the Lock Screen and the Dynamic Island, small enough for ActivityKit's 4 KB.
public struct Glance: Codable, Hashable, Sendable {
    public let caught: Int
    public let lastLine: String
    /// When the shift ended, on the clock of the night.
    public let until: String
    public let demo: Bool
    /// One letter per light, in file order.
    private let field: String

    public init(_ night: Night) {
        caught = night.counts.caught
        lastLine = night.lastLine
        demo = night.demo
        until = seconds(night.end).map { night.clock(Date(timeIntervalSince1970: $0)) } ?? ""
        field = String(night.lights.map { light in
            switch light.outcome {
            case .caught: "c"
            case .needsYou: "n"
            case .open: "o"
            }
        })
    }

    public var outcomes: [Night.Outcome] {
        field.map { $0 == "c" ? .caught : $0 == "n" ? .needsYou : .open }
    }
}

#if os(iOS)
import ActivityKit

public struct NightActivity: ActivityAttributes {
    public typealias ContentState = Glance
    public init() {}
}
#endif
