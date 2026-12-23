import Foundation
import Lights

/// One line of bin/feed.ts. The feed decides what is going on; the app only draws it.
struct Live: Decodable, Equatable {
    enum Phase: String, Decodable { case idle, working, down, over }

    let phase: Phase
    let demo: Bool
    let shift: String?
    let caught: Int
    let latest: [Night.Outcome]
    let downSince: String?
    let night: String?

    var downDate: Date? {
        downSince.flatMap { try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse($0) }
    }
}

/// Where node, the repo and the run directory are. build.sh writes the file, the environment wins.
struct Settings: Decodable {
    var node: String
    var repo: String
    var runs: String

    static func read() -> Settings? {
        guard let file = Bundle.main.url(forResource: "settings", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              var settings = try? JSONDecoder().decode(Settings.self, from: data) else { return nil }
        settings.runs = ProcessInfo.processInfo.environment["NIGHT_RUNS_DIR"] ?? settings.runs
        return settings
    }
}

/// Runs bin/feed.ts and hands over its lines. The feed ends by itself when this app does.
@MainActor
final class Feed {
    private let settings: Settings
    private let onLive: (Live) -> Void
    private var process: Process?
    private var stdin: Pipe?

    init(_ settings: Settings, onLive: @escaping (Live) -> Void) {
        self.settings = settings
        self.onLive = onLive
    }

    func start() {
        let process = Process(), out = Pipe(), stdin = Pipe()
        process.executableURL = URL(filePath: settings.node)
        process.arguments = [settings.repo + "/bin/feed.ts"]
        process.environment = ProcessInfo.processInfo.environment.merging(["NIGHT_RUNS_DIR": settings.runs]) { $1 }
        process.standardInput = stdin
        process.standardOutput = out
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            NSLog("The feed did not start: %@", error.localizedDescription)
            return retry()
        }
        self.process = process
        self.stdin = stdin
        let lines = out.fileHandleForReading
        Task { [weak self] in
            do {
                for try await line in lines.bytes.lines {
                    guard let live = try? JSONDecoder().decode(Live.self, from: Data(line.utf8)) else { continue }
                    self?.onLive(live)
                }
            } catch {}
            self?.retry()
        }
    }

    /// The feed should outlive everything but this app. If it ends anyway, look again a little later.
    private func retry() {
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            self?.start()
        }
    }
}
