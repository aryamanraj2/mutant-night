import Foundation
import Testing
@testable import Lights

/// What the TypeScript original answers for night2. See test/apps-golden.test.ts.
private struct Golden: Decodable {
    struct Play: Decodable { let play, clock, down, heat: Double; let killed, back: Int }
    struct Spring: Decodable { let t, response, damping, value: Double }
    struct Pour: Decodable { let since, distance, value: Double }
    let duration: Double
    let litAt: [Double?]
    let plays: [Play]
    let springs: [Spring]
    let pours: [Pour]
}

private func file(_ name: String) throws -> Data {
    try Data(contentsOf: #require(Bundle.module.url(forResource: name, withExtension: "json")))
}

private func night2() throws -> Night { try Night.read(file("night")) }

private func close(_ a: Double, _ b: Double, _ slack: Double = 0.00001) -> Bool { abs(a - b) < slack }

@Test func theNightReads() throws {
    let night = try night2()
    #expect(night.lights.count == 505)
    #expect(night.counts.caught == 168)
    #expect(night.counts.needsYou == 22)
    #expect(night.counts.open == 315)
    #expect(night.lastLine == "168 bugs can't come back.")
    #expect(night.crashes.count == 23)
    #expect(night.sentBack.count == 1)
    #expect(!night.demo)
}

@Test func theMathsMatchesTheOriginal() throws {
    let golden = try JSONDecoder().decode(Golden.self, from: file("golden"))
    let reel = try Reel(night2())
    #expect(close(reel.duration, golden.duration))
    #expect(reel.litAt.count == golden.litAt.count)
    for (mine, theirs) in zip(reel.litAt, golden.litAt) {
        #expect(theirs.map { close(mine, $0) } ?? (mine == .infinity))
    }
    for p in golden.plays {
        #expect(close(reel.time(at: p.play).timeIntervalSince1970, p.clock, 0.001))
        #expect(close(reel.down(at: p.play), p.down))
        let crashes = reel.crashes(by: p.play)
        #expect(crashes.killed == p.killed && crashes.back == p.back)
        #expect(close(Reel.heat(litAt: reel.litAt.first { $0 < p.play } ?? .infinity, play: p.play), p.heat))
    }
    for s in golden.springs { #expect(close(spring(s.t, response: s.response, damping: s.damping), s.value)) }
    for p in golden.pours { #expect(close(Reel.pour(since: p.since, distance: p.distance, farthest: 400), p.value)) }
}

@Test func aLightAtTheVeryEndStillCools() throws {
    let night = try night2()
    let last = try #require(night.lights.compactMap(\.at).max()), end = try #require(night.end)
    let text = try String(decoding: file("night"), as: UTF8.self).replacing("\"end\":\"\(end)\"", with: "\"end\":\"\(last)\"")
    let reel = try Reel(Night.read(Data(text.utf8)))
    let lit = try #require(reel.litAt.filter(\.isFinite).max())
    #expect(close(reel.duration, lit + 0.4))
    #expect(Reel.heat(litAt: lit, play: reel.duration) < 0.00001)
}

@Test func theFieldCountsUpAndEndsOnTheRealNumber() throws {
    let field = try Field(night2())
    let steps = stride(from: 0, through: field.reel.duration, by: 0.1).map(field.caught)
    #expect(steps.first == 0)
    #expect(steps == steps.sorted())
    #expect(field.caught(at: field.reel.duration) == 168)
}

@Test func theNearestLightIsPicked() throws {
    let field = try Field(night2())
    let rect = CGRect(x: 10, y: 20, width: 460, height: 460 * field.aspect)
    #expect(field.rows == 11 && field.columns == 46)
    #expect(Reel.grid(20) == (2, 12) && Reel.grid(0) == (1, 12) && Reel.grid(100) == (5, 20))
    #expect(Reel.uprightGrid(505) == (26, 20) && Reel.uprightGrid(20) == (5, 8))
    for i in [0, 10, 11, 250, 504] {
        #expect(field.light(at: field.spot(i, in: rect), in: rect) == i)
    }
    #expect(field.light(at: CGPoint(x: 11, y: 21), in: rect) == 0)
    // The last column is not full: below its end the last light is the nearest.
    #expect(field.light(at: CGPoint(x: 469, y: rect.maxY - 1), in: rect) == 504)
    #expect(field.light(at: CGPoint(x: 300, y: 500), in: rect) == nil)
}

@Test func onlyGitHubLinksOpen() throws {
    let night = try night2()
    #expect(night.lights.first { $0.pr != nil }?.link?.host() == "github.com")
    let evil = String(decoding: try file("night"), as: UTF8.self).replacingOccurrences(of: "https://github.com/", with: "file:///")
    #expect(try Night.read(Data(evil.utf8)).lights.allSatisfy { $0.link == nil })
}

@Test func theClockUsesTheNightsOwnZone() throws {
    let night = try night2()
    #expect(night.clock(Reel(night).time(at: 0)) == "00:00")
    #expect(night.clock(Reel(night).time(at: 100)) == "06:00")
}

@MainActor @Test func thePlayerPoursPlaysHoldsAndFilters() throws {
    let player = try Player(night2())
    let t0 = Date(timeIntervalSince1970: 1_000_000)
    #expect(player.moment(at: t0).play == player.duration)
    player.open(calm: false, now: t0)
    #expect(player.isPlaying)
    #expect(player.moment(at: t0.addingTimeInterval(1)).play == 0)
    #expect(close(player.moment(at: t0.addingTimeInterval(1)).since, 1))
    #expect(close(player.moment(at: t0.addingTimeInterval(Reel.intro + 2)).play, 2))
    player.toggle(now: t0.addingTimeInterval(Reel.intro + 2))
    #expect(!player.isPlaying)
    #expect(close(player.moment(at: t0.addingTimeInterval(500)).play, 2))
    player.toggle(now: t0.addingTimeInterval(500))
    #expect(close(player.moment(at: t0.addingTimeInterval(503)).play, 5))
    player.filter(.needsYou)
    #expect(player.show == .needsYou)
    #expect(player.moment(at: t0).play == player.duration)
    player.filter(.needsYou)
    #expect(player.show == nil)
    player.open(calm: true, now: t0)
    #expect(!player.isPlaying)
    #expect(player.moment(at: t0).since > 1_000_000)
}

@Test func theLockScreenGetsTheWholeFieldInFourKilobytes() throws {
    let glance = try Glance(night2())
    #expect(try glance.outcomes == night2().lights.map(\.outcome))
    #expect(glance.until == "06:00")
    #expect(try JSONEncoder().encode(glance).count < 3500) // ActivityKit refuses more than 4 KB
}

@MainActor @Test func theCaptionsAreThoseOfThePage() throws {
    let player = try Player(night2())
    #expect(Caption(player, player.moment(at: .now)).headline == "168 bugs can't come back.")
    #expect(Caption(player, player.moment(at: .now)).crashes == "Killed 23×, back 23×")
    #expect(Caption(player, Moment(play: 0, since: 1)).headline == "505 bugs got past the old tests.")
    let first = try #require(player.field.reel.pauses.first)
    #expect(Caption(player, Moment(play: (first.from + first.to) / 2)).headline == "The crew was just killed.")
    #expect(Caption(player, Moment(play: 0)).crashes == "")
}
