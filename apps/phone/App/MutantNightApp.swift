import ActivityKit
import Lights
import SwiftUI

@main
struct MutantNightApp: App {
    var body: some Scene {
        WindowGroup {
            RootView().preferredColorScheme(.dark)
        }
    }
}

/// Reads night.json from bin/serve.ts on the Mac. The simulator shares the Mac's own address.
enum Server {
    static let base = URL(string: "http://127.0.0.1:8787")!
    static let page = base.appending(path: "morning-report.html")

    static func night() async throws -> Night {
        let (data, response) = try await URLSession.shared.data(from: base.appending(path: "night.json"))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.fileDoesNotExist) }
        return try Night.read(data)
    }
}

struct RootView: View {
    @Environment(\.accessibilityReduceMotion) private var calm
    @Environment(\.scenePhase) private var phase
    @State private var player: Player?
    @State private var failed = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let player {
                NightView(player: player)
            } else if failed {
                nothingYet
            }
        }
        .task { await load() }
    }

    private var nothingYet: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("No report here yet.").font(.system(size: 30, weight: .semibold))
            Text("Start the server on the Mac, in the repo:").foregroundStyle(.secondary)
            Text("node bin/serve.ts").font(.system(.body, design: .monospaced))
            Button("Try again") { Task { await load() } }
                .buttonStyle(Pill(isOn: true, minWidth: 110))
                .padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(28)
    }

    private func load() async {
        do {
            let night = try await Server.night()
            failed = false
            let player = Player(night, upright: true)
            player.open(calm: calm)
            self.player = player
            await LockScreen.show(night)
        } catch {
            failed = true
        }
    }
}

/// Keeps last night on the Lock Screen. The app starts it when it reads the report; nothing arrives overnight.
enum LockScreen {
    static func show(_ night: Night) async {
        for old in Activity<NightActivity>.activities { await old.end(nil, dismissalPolicy: .immediate) }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        _ = try? Activity.request(attributes: NightActivity(), content: .init(state: Glance(night), staleDate: nil))
    }
}
