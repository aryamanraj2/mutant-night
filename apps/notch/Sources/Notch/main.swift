import AppKit
import Lights
import SwiftUI

/// Counts drawn frames when NOTCH_FRAMES is set, to check the movement is as smooth as the screen.
@MainActor
final class FrameCounter {
    static let shared = FrameCounter()
    private let isOn = ProcessInfo.processInfo.environment["NOTCH_FRAMES"] != nil
    private var frames: [Date] = []

    func count(_ now: Date) {
        guard isOn, frames.last != now else { return }
        if let last = frames.last, now.timeIntervalSince(last) > 0.5 { frames = [] }
        frames.append(now)
        guard frames.count == 1000 else { return }
        let gaps = zip(frames.dropFirst(), frames).map { $0.timeIntervalSince($1) }.sorted()
        let line = String(format: "%.1f frames a second, median gap %.2f ms, 99%% under %.2f ms, longest %.2f ms\n", 999 / gaps.reduce(0, +), gaps[499] * 1000, gaps[989] * 1000, gaps[998] * 1000)
        FileHandle.standardError.write(Data(line.utf8))
        frames = []
    }
}

final class NotchPanel: NSPanel {
    init(frame: NSRect) {
        super.init(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        // Above the menu bar, on every space, and next to full-screen apps.
        level = .screenSaver
        collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        isReleasedWhenClosed = false
        acceptsMouseMovedEvents = true
        animationBehavior = .none
    }

    override var canBecomeKey: Bool { true }

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// Takes the first click: the panel is never the active app.
final class HostingView: NSHostingView<NotchView> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var stage: Stage!
    private var panel: NotchPanel!
    private var feed: Feed?
    private var status: NSStatusItem!
    private var monitors: [Any] = []
    private var night: Night?
    private var hasNotch = false
    private static let openedShift = "openedShift"

    func applicationDidFinishLaunching(_ notification: Notification) {
        let screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.screens[0]
        hasNotch = screen.safeAreaInsets.top > 0
        stage = Stage(notch: Self.notchSize(of: screen))
        let frame = NSRect(
            x: screen.frame.midX - Plan.window.width / 2, y: screen.frame.maxY - Plan.window.height,
            width: Plan.window.width, height: Plan.window.height
        )
        panel = NotchPanel(frame: frame)
        panel.contentView = HostingView(rootView: NotchView(stage: stage, actions: .init(
            openLink: { NSWorkspace.shared.open($0) },
            close: { [weak self] in self?.close() }
        )))
        makeMenu()
        watchKeysAndClicks()
        watchForMorning()
        refresh()
        guard let settings = Settings.read() else {
            NSLog("No settings.json in the app. Build it with apps/notch/build.sh.")
            return
        }
        feed = Feed(settings) { [weak self] live in self?.take(live) }
        feed?.start()
    }

    private static func notchSize(of screen: NSScreen) -> CGSize {
        guard let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea else {
            return CGSize(width: 185, height: 32) // a screen without a notch gets one while the app shows something
        }
        return CGSize(width: screen.frame.width - left.width - right.width, height: screen.safeAreaInsets.top)
    }

    // MARK: The night

    private func take(_ live: Live) {
        stage.show(live)
        if live.phase == .over, let file = live.night, let data = try? Data(contentsOf: URL(filePath: file)) {
            night = try? Night.read(data)
        }
        refresh()
        openIfMorning()
    }

    /// Once per shift: when it is over and somebody is at the Mac.
    private func openIfMorning() {
        guard let live = stage.live, live.phase == .over, let shift = live.shift, let night, Self.isSomebodyHere,
              UserDefaults.standard.string(forKey: Self.openedShift) != shift else { return }
        UserDefaults.standard.set(shift, forKey: Self.openedShift)
        open(night)
    }

    private static var isSomebodyHere: Bool {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        let isLocked = session?["CGSSessionScreenIsLocked"] as? Bool ?? false
        return !isLocked && CGDisplayIsAsleep(CGMainDisplayID()) == 0
    }

    private func watchForMorning() {
        let look: @Sendable (Notification) -> Void = { [weak self] _ in
            Task { @MainActor in
                // The lock screen needs a moment to leave, or the opening is lost behind it.
                try? await Task.sleep(for: .milliseconds(700))
                self?.openIfMorning()
            }
        }
        for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main, using: look)
        }
        DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main, using: look)
    }

    // MARK: Open and close

    private func open(_ night: Night) {
        stage.open(night)
        refresh()
        panel.makeKeyAndOrderFront(nil)
    }

    private func close() {
        stage.close()
        refresh()
        Task {
            try? await Task.sleep(for: .milliseconds(700))
            refresh()
        }
    }

    private func refresh() {
        // While it is small it is only there to be seen: clicks go to the menu bar behind it.
        panel.ignoresMouseEvents = !stage.isOpen
        if stage.isOpen { return }
        // Over a real notch the black shape cannot be seen, and it puts the notch into screen recordings.
        if stage.isVisible || hasNotch { panel.orderFrontRegardless() } else { panel.orderOut(nil) }
    }

    private func watchKeysAndClicks() {
        monitors = [
            NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                MainActor.assumeIsolated { self?.press(event) == true } ? nil : event
            },
            // A click anywhere else puts it away, like any other panel under the menu bar.
            NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                MainActor.assumeIsolated { self?.close() }
            },
        ].compactMap { $0 }
    }

    private func press(_ event: NSEvent) -> Bool {
        guard stage.isOpen, let player = stage.player else { return false }
        switch event.specialKey {
        case .leftArrow: pick(player, by: -player.field.rows)
        case .rightArrow: pick(player, by: player.field.rows)
        case .upArrow: pick(player, by: -1)
        case .downArrow: pick(player, by: 1)
        case .carriageReturn, .enter:
            guard let link = player.picked.flatMap({ player.field.night.lights[$0].link }) else { return false }
            NSWorkspace.shared.open(link)
        default:
            switch event.charactersIgnoringModifiers {
            case "\u{1b}": close()
            case " ": player.toggle()
            default: return false
            }
        }
        return true
    }

    private func pick(_ player: Player, by step: Int) {
        let next = player.picked.map { $0 + step } ?? 0
        if player.field.night.lights.indices.contains(next) { player.picked = next }
    }

    // MARK: Menu

    private func makeMenu() {
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let dots = NSImage(size: NSSize(width: 16, height: 16), flipped: false) { _ in
            for (x, y) in [(2.0, 9.5), (9.5, 9.5), (2.0, 2.0)] { NSBezierPath(ovalIn: NSRect(x: x, y: y, width: 4.5, height: 4.5)).fill() }
            let ring = NSBezierPath(ovalIn: NSRect(x: 10, y: 2.5, width: 3.5, height: 3.5))
            ring.stroke()
            return true
        }
        dots.isTemplate = true
        status.button?.image = dots
        status.button?.setAccessibilityLabel("Mutant Night")
        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.delegate = self
        menu.addItem(withTitle: "Open again", action: #selector(openAgain), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate), keyEquivalent: "q")
        status.menu = menu
    }

    @objc private func openAgain() {
        if let night { open(night) }
    }
}

extension AppDelegate: NSMenuDelegate {
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.items.first?.isEnabled = night != nil
        menu.items.first?.title = night == nil ? "No finished night yet" : "Open again"
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
