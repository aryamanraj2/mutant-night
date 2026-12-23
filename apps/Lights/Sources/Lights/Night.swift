import Foundation

/// night.json, written by the crew's report at the end of every shift. The page is made from the same object.
public struct Night: Codable, Equatable, Sendable {
    public enum Outcome: String, Codable, Sendable {
        case caught
        case needsYou = "needs-you"
        case open
    }

    public struct Light: Codable, Equatable, Sendable {
        public let key: String
        public let line: Int
        public let source: String?
        public let change: String
        public let outcome: Outcome
        public let at: String?
        public let pr: String?
        public let reason: String?
        public let why: String?
        public let text: String

        /// Only GitHub links are ever opened, whatever the file says.
        public var link: URL? {
            guard let pr, pr.hasPrefix("https://github.com/") else { return nil }
            return URL(string: pr)
        }
    }

    public struct Crash: Codable, Equatable, Sendable {
        public let at: String
        public let backAt: String?
    }

    public struct Counts: Codable, Equatable, Sendable {
        public let planted, lights, caught, needsYou, judged, stopped, open, inProgress, neverStarted: Int
    }

    public struct Score: Codable, Equatable, Sendable {
        public let before, after: Double?
    }

    public struct SentBack: Codable, Equatable, Sendable {
        public let line: Int
        public let pr: String?
        public let at: String
        public let acceptedAt: String?
    }

    public struct Target: Codable, Equatable, Sendable {
        public let repo, file: String
    }

    public let version: Int
    public let demo: Bool
    public let timeZone: String
    public let target: Target?
    public let start: String?
    public let end: String?
    public let lastLine: String
    public let lights: [Light]
    public let crashes: [Crash]
    public let counts: Counts
    public let score: Score
    public let sentBack: [SentBack]

    public static func read(_ data: Data) throws -> Night {
        try JSONDecoder().decode(Night.self, from: data)
    }

    /// 24-hour HH:MM in the night's own zone.
    public func clock(_ date: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}

/// The log writes milliseconds, which the plain ISO 8601 parser refuses.
func seconds(_ text: String?) -> Double? {
    guard let text else { return nil }
    let style = Date.ISO8601FormatStyle(includingFractionalSeconds: text.contains("."))
    return (try? style.parse(text))?.timeIntervalSince1970
}
