import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clockAt, clockText, columnsFor, crashesBy, describe, downAt, FIRST_PAUSE_S, heatAt, INTRO_S, lastLine, makeReel,
  MAX_PAUSES_S, PAUSE_S, playAt, pourAt, spotOf, spring, TRAVEL_S,
} from "../src/report/lights.ts";
import { at, caught, light, night } from "./fixtures/night.ts";

const close = (a: number, b: number, by = 1e-6): void => assert.ok(Math.abs(a - b) <= by, `${a} is not close to ${b}`);

test("the reel is the night plus one pause per crash", () => {
  const reel = makeReel(night());
  close(reel.duration, TRAVEL_S + FIRST_PAUSE_S + PAUSE_S);
  assert.equal(reel.pauses.length, 2);
  close(reel.pauses[0].to - reel.pauses[0].from, FIRST_PAUSE_S);
  close(reel.pauses[1].to - reel.pauses[1].from, PAUSE_S);
  assert.equal(clockAt(reel, 0), Date.parse(at(0)));
  assert.equal(clockAt(reel, 999), Date.parse(at(360)));
  assert.equal(clockAt(reel, -1), Date.parse(at(0)));
});

test("clock time and play time are each other's inverse, forwards and backwards", () => {
  const reel = makeReel(night());
  for (const minutes of [0, 10, 60, 60.2, 60.5, 100, 240.1, 359, 360]) {
    close(clockAt(reel, playAt(reel, Date.parse(at(minutes)))), Date.parse(at(minutes)), 1);
  }
  let last = -1;
  for (let play = 0; play <= reel.duration; play += 0.05) {
    assert.ok(clockAt(reel, play) >= last);
    last = clockAt(reel, play);
  }
});

test("a light comes on at its own minute and never while the crew is down", () => {
  const n = night();
  const reel = makeReel(n);
  assert.equal(reel.litAt[13], Infinity);
  n.lights.forEach((l, i) => {
    if (l.at !== null) {
      close(clockAt(reel, reel.litAt[i]), Date.parse(l.at), 1);
      assert.equal(downAt(reel, reel.litAt[i]), 0);
    }
  });
});

test("down fades in and out around a crash, and is 0 everywhere else", () => {
  const reel = makeReel(night());
  const [p] = reel.pauses;
  assert.equal(downAt(reel, p.from), 0);
  assert.equal(downAt(reel, (p.from + p.to) / 2), 1);
  assert.ok(downAt(reel, p.from + 0.03) > 0 && downAt(reel, p.from + 0.03) < 1);
  assert.equal(downAt(reel, p.to), 0);
  assert.deepEqual(crashesBy(reel, 0), { killed: 0, back: 0 });
  assert.deepEqual(crashesBy(reel, (p.from + p.to) / 2), { killed: 1, back: 0 });
  assert.deepEqual(crashesBy(reel, reel.duration), { killed: 2, back: 2 });
});

test("a night full of crashes stays short, and one that never came back lasts until the next", () => {
  const crashes = Array.from({ length: 200 }, (_, i) => ({ at: at(i + 1), backAt: i % 2 === 0 ? at(i + 1.5) : null, stage: null, by: "insomnia" as const }));
  const reel = makeReel(night({ crashes }));
  assert.ok(reel.duration <= TRAVEL_S + MAX_PAUSES_S + 1e-6);
  assert.equal(reel.pauses[1].toMs, Date.parse(at(3)));
  assert.equal(reel.pauses.at(-1)?.toMs, Date.parse(at(360)));
});

test("a night without times or crashes still makes a reel", () => {
  const reel = makeReel(night({ start: null, end: null, crashes: [], lights: [] }));
  assert.equal(clockAt(reel, 3), 0);
  assert.equal(downAt(reel, 3), 0);
  assert.deepEqual(reel.litAt, []);
});

test("a light is hot when it comes on and cools to nothing", () => {
  assert.equal(heatAt(2, 1.9), 0);
  assert.equal(heatAt(2, 2), 1);
  close(heatAt(2, 2.2), 0.5);
  assert.equal(heatAt(2, 5), 0);
  assert.equal(heatAt(Infinity, 5), 0);
});

test("springs start at 0, settle at 1, and only the soft ones overshoot", () => {
  const peak = (damping: number): number => Math.max(...Array.from({ length: 300 }, (_, i) => spring(i / 100, 0.52, damping)));
  for (const damping of [0.78, 1]) {
    assert.equal(spring(0, 0.52, damping), 0);
    assert.equal(spring(-1, 0.52, damping), 0);
    close(spring(3, 0.52, damping), 1, 1e-3);
    assert.equal(spring(Infinity, 0.52, damping), 1);
  }
  assert.ok(peak(0.78) > 1.01 && peak(0.78) < 1.05);
  assert.ok(peak(1) <= 1);
});

test("the near lights leave the notch first and all have landed when the night starts", () => {
  assert.ok(pourAt(0.4, 1, 24) > pourAt(0.4, 12, 24));
  assert.equal(pourAt(0.4, 24, 24), 0);
  close(pourAt(INTRO_S, 24, 24), 1, 0.01);
  assert.equal(pourAt(Infinity, 24, 24), 1);
});

test("the field is filled column by column, 11 to a column", () => {
  assert.deepEqual(spotOf(0), { x: 0.5, y: 0.5 });
  assert.deepEqual(spotOf(10), { x: 0.5, y: 10.5 });
  assert.deepEqual(spotOf(11), { x: 1.5, y: 0.5 });
  assert.equal(columnsFor(505), 46);
  assert.equal(columnsFor(0), 1);
});

test("every light says what became of it, in the night's own time zone", () => {
  const say = (over: Parameters<typeof light>[0]): string => describe(light(over), "Asia/Kolkata").text;
  assert.equal(describe(caught(1401, 1, 37), "Asia/Kolkata").text, "Line 1401. Caught at 00:01, pull request 37.");
  assert.equal(describe(caught(9, 1, null), "Asia/Kolkata").text, "Line 9. Caught at 00:01.");
  assert.equal(say({ outcome: "caught", status: "accepted" }), "Line 7. Caught.");
  assert.match(say({ outcome: "needs-you", status: "stuck", why: "judged" }), /The Hunter says no test can catch this one\. Please check\./);
  assert.match(say({ outcome: "needs-you", status: "stuck", why: "stopped" }), /Nobody has looked/);
  assert.match(say({ status: "auditing" }), /check had not finished/);
  assert.match(say({ status: "hunting" }), /still on it/);
  assert.match(say({ status: "rejected" }), /refused/);
  assert.match(say({}), /never got to it/);
  assert.equal(describe(light({ change: "" }), "UTC").to, "(nothing)");
  assert.equal(clockText(Date.parse(at(0)), "UTC"), "18:30");
});

test("the last line is about bugs that were caught, and says when they were practice", () => {
  const line = (n: number, demo = false): string => lastLine(night({ demo, counts: { ...night().counts, caught: n } }));
  assert.equal(line(168), "168 bugs can't come back.");
  assert.equal(line(1), "1 bug can't come back.");
  assert.equal(line(0), "No bug was caught this time.");
  assert.equal(line(20, true), "20 practice bugs can't come back.");
});
