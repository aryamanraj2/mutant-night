import Lights
import SafariServices
import SwiftUI

/// Last night on one screen. The lights come out of the Dynamic Island, as they come out of the notch on the Mac.
struct NightView: View {
    let player: Player
    @State private var isReading = false
    @Environment(\.openURL) private var openURL

    private static let side = 20.0

    var body: some View {
        TimelineView(.animation(paused: !player.isPlaying)) { timeline in
            let moment = player.moment(at: player.isPlaying ? timeline.date : .now)
            let caption = Caption(player, moment)
            let arrived = { (delay: Double) in min(1, max(0, (moment.since - delay) / 0.3)) }
            GeometryReader { box in
                let top = box.safeAreaInsets.top
                let width = box.size.width - 2 * Self.side
                let field = CGRect(x: Self.side, y: top + 54, width: width, height: width * player.field.aspect)
                VStack(alignment: .leading, spacing: 0) {
                    bar(caption).frame(height: 44).opacity(arrived(0.45))
                    Color.clear.frame(height: field.height + 38)
                    Text(caption.headline)
                        .font(.system(size: 30, weight: .semibold))
                        .tracking(-0.6)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .frame(height: 40)
                        .opacity(arrived(0.7))
                    NightTimeline(player: player, moment: moment)
                        .frame(height: 38)
                        .padding(.top, 12)
                        .opacity(arrived(0.8))
                    Filters(player: player)
                        .padding(.top, 18)
                        .opacity(arrived(0.9))
                    Group {
                        if let picked = player.picked { readout(player.field.night.lights[picked]) } else { tools(caption) }
                    }
                    .frame(height: 62, alignment: .topLeading)
                    .padding(.top, 14)
                    .opacity(arrived(0.9))
                }
                .padding(.horizontal, Self.side)
                .padding(.top, top)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background { lights(field, moment, mouth: CGPoint(x: box.size.width / 2, y: 32)) }
                .ignoresSafeArea()
            }
        }
        .foregroundStyle(.white)
        .sensoryFeedback(.selection, trigger: player.picked)
        .sheet(isPresented: $isReading) { Page(url: Server.page).ignoresSafeArea() }
    }

    private func lights(_ rect: CGRect, _ moment: Moment, mouth: CGPoint) -> some View {
        Canvas { context, _ in
            player.field.draw(in: &context, rect: rect, mouth: mouth, moment: moment, show: player.show, picked: player.picked)
        }
        .contentShape(Path(rect.insetBy(dx: -10, dy: -10)))
        .gesture(DragGesture(minimumDistance: 0).onChanged { drag in
            guard moment.since > Reel.intro else { return }
            player.picked = player.field.light(at: drag.location, in: rect)
        })
        .accessibilityElement()
        .accessibilityLabel("\(player.field.night.counts.caught) caught, \(player.field.night.counts.needsYou) need you, \(player.field.night.counts.open) still open")
    }

    private func bar(_ caption: Caption) -> some View {
        HStack(spacing: 7) {
            Text(caption.clock).foregroundStyle(.white)
            if player.field.night.demo { Text("Practice crew, made-up bugs") }
            Spacer()
            Text(caption.crashes)
        }
        .font(.system(size: 15, weight: .semibold))
        .monospacedDigit()
        .foregroundStyle(Color(white: 0.65))
    }

    private func tools(_ caption: Caption) -> some View {
        HStack(spacing: 8) {
            Button(caption.button) { player.toggle() }.buttonStyle(Pill(isOn: false, minWidth: 84))
            Button("Read the report") { isReading = true }.buttonStyle(Pill(isOn: false))
        }
    }

    private func readout(_ light: Night.Light) -> some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text(light.text).font(.system(size: 14, weight: .medium)).lineLimit(2)
                HStack(spacing: 6) {
                    if let source = light.source { Text(source).strikethrough().foregroundStyle(Color(white: 0.56)) }
                    Text(light.change.isEmpty ? "(nothing)" : light.change)
                }
                .font(.system(size: 12, design: .monospaced))
                .lineLimit(1)
            }
            Spacer(minLength: 12)
            if let link = light.link {
                Button("Open") { openURL(link) }.buttonStyle(Pill(isOn: true))
            }
        }
    }
}

/// morning-report.html, from the same server and made from the same night.json.
private struct Page: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
