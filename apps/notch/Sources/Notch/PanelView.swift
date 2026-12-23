import Lights
import SwiftUI

/// The open panel: the same lights, timeline and filters as morning-report.html.
struct PanelView: View {
    let player: Player
    let stage: Stage
    let now: Date
    let actions: NotchView.Actions

    private var night: Night { player.field.night }
    private var size: CGSize { Plan.field(player) }
    private var moment: Moment { player.moment(at: now) }
    private var caption: Caption { Caption(player, moment) }

    /// Text arrives after the lights have passed it.
    private func arrived(_ delay: Double) -> Double {
        min(1, max(0, (moment.since - delay) / 0.3))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            bar.frame(height: stage.notch.height)
            Color.clear.frame(height: Plan.above + size.height + 16)
            headline.opacity(arrived(0.7))
            NightTimeline(player: player, moment: moment)
                .frame(height: 38)
                .padding(.top, 10)
                .opacity(arrived(0.8))
            Group {
                if let picked = player.picked {
                    readout(night.lights[picked])
                } else {
                    tools
                }
            }
            .frame(height: 40, alignment: .leading)
            .padding(.top, 8)
            .opacity(arrived(0.9))
        }
        .padding(.horizontal, Plan.side)
        .background(alignment: .top) { lights }
    }

    /// The canvas covers the whole panel, because the lights start in the notch.
    private var lights: some View {
        let rect = CGRect(origin: CGPoint(x: Plan.side, y: stage.notch.height + Plan.above), size: size)
        return Canvas { context, _ in
            FrameCounter.shared.count(now)
            player.field.draw(
                in: &context, rect: rect, mouth: CGPoint(x: rect.midX, y: stage.notch.height - 6),
                moment: moment, show: player.show, picked: player.picked
            )
        }
        .contentShape(Path(rect.insetBy(dx: -8, dy: -8)))
        .onContinuousHover { phase in
            guard case .active(let point) = phase, moment.since > Reel.intro else { return player.picked = nil }
            player.picked = player.field.light(at: point, in: rect)
        }
        .onTapGesture { point in
            if let i = player.field.light(at: point, in: rect), let link = night.lights[i].link { actions.openLink(link) }
        }
        .accessibilityElement()
        .accessibilityLabel("\(night.counts.caught) caught, \(night.counts.needsYou) need you, \(night.counts.open) still open")
    }

    private var bar: some View {
        HStack {
            HStack(spacing: 7) {
                Text(caption.clock).foregroundStyle(.white)
                if night.demo { Text("Practice crew, made-up bugs") }
            }
            Spacer()
            Text(caption.crashes)
        }
        .font(.system(size: 13, weight: .semibold))
        .monospacedDigit()
        .foregroundStyle(Color(white: 0.65))
        .opacity(arrived(0.45))
    }

    private var headline: some View {
        Text(caption.headline)
            .font(.system(size: 27, weight: .semibold))
            .tracking(-0.5)
            .monospacedDigit()
            .foregroundStyle(.white)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(height: 34)
    }

    private var tools: some View {
        HStack(spacing: 8) {
            Button(caption.button) { player.toggle() }.buttonStyle(Pill(isOn: false, minWidth: 74))
            Filters(player: player)
        }
    }

    private func readout(_ light: Night.Light) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(light.text + (light.link == nil ? "" : " Click to open it."))
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(white: 0.88))
            HStack(spacing: 6) {
                if let source = light.source { Text(source).strikethrough().foregroundStyle(Color(white: 0.56)) }
                Text(light.change.isEmpty ? "(nothing)" : light.change).foregroundStyle(.white)
            }
            .font(.system(size: 12, design: .monospaced))
        }
        .lineLimit(1)
    }
}
