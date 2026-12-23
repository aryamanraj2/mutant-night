import assert from "node:assert/strict";
import { test } from "node:test";
import { makeReel } from "../src/report/lights.ts";
import {
  copyAt, DOWN_S, fieldOf, GATES, LIT, NEEDS_YOU, newestAt, nightAt, plugAt, RECOUNT_S, recountAt, RUN_UP_S, stageAt, STEPS, STOPPED_AT,
  trackOf, UNLIT, walkerAt,
} from "../src/site/scenes.ts";
import type { Size, Story } from "../src/site/scenes.ts";
import { springEase } from "../src/site/style.ts";
import { at } from "./fixtures/night.ts";
import { RECOUNT, siteNight } from "./fixtures/site.ts";

const WIDE: Size = { w: 1440, h: 900 };
const PHONE: Size = { w: 390, h: 844 };
const bits = (text: string): boolean[] => Array.from(text, (c) => c === "1");
const STORY: Story = { past: bits(RECOUNT.file), tested: bits(RECOUNT.tested), outcomes: siteNight().lights.map((l) => l.outcome), chosen: 0 };

test("the stage starts empty, shows every planted bug, then only the ones that got past", () => {
  assert.equal(stageAt(-1, STORY, WIDE).sparks.length, 0);
  assert.equal(stageAt(0, STORY, WIDE).sparks.length, 40);
  assert.equal(stageAt(1, STORY, WIDE).sparks.length, 14);
  const field = fieldOf(14, WIDE, 0.37, 0.44);
  const resting = stageAt(1, STORY, WIDE).sparks.filter((_, i) => i < 13);
  resting.forEach((s, i) => assert.ok(Math.abs(s.x - field.spots[i + 1].x) < 0.01, `light ${i + 1} is in its place`));
});

test("bugs on lines the old tests never run step back when the page says so", () => {
  const { sparks } = stageAt(2, STORY, WIDE);
  const bright = sparks.filter((s) => s.colour[0] > 120).length;
  assert.equal(bright, 12);
});

test("one light goes through the checks alone, bounces off check 4, and gets through the second time", () => {
  assert.equal(stageAt(3, STORY, WIDE).sparks.length, 1);
  const { gates, start, end } = trackOf(WIDE);
  const wall = gates[STOPPED_AT - 1];
  for (let p = 4; p < 6; p += 0.02) {
    assert.ok(walkerAt(p, WIDE, 12) + 12 < wall, `it never passes check 4 on the first try, at ${p.toFixed(2)}`);
  }
  const stopped = stageAt(5, STORY, WIDE).gates;
  assert.equal(stopped.length, GATES);
  assert.deepEqual(stopped.map((g) => g.passed), [true, true, true, false, false, false]);
  assert.equal(stopped[STOPPED_AT - 1].gap, 0);
  assert.ok(Math.abs(walkerAt(5.99, WIDE, 12) - start) < 1, "the Coach sends it back to the start");
  const through = stageAt(7, STORY, WIDE);
  assert.ok(through.gates.every((g) => g.passed && g.gap > 0));
  assert.ok(Math.abs(through.sparks[0].x - end) < 1);
});

test("the last step is the night as it ended, on a wide screen and on a phone", () => {
  for (const size of [WIDE, PHONE]) {
    const { sparks, gates } = stageAt(8, STORY, size);
    assert.equal(gates.length, 0);
    assert.equal(sparks.length, 14);
    const count = (colour: readonly number[]): number => sparks.filter((s) => s.colour.every((v, i) => Math.abs(v - colour[i]) < 1)).length;
    assert.deepEqual([count(LIT), count(NEEDS_YOU), count(UNLIT)], [4, 2, 8]);
    assert.ok(sparks.every((s) => s.x > 0 && s.x < size.w && s.y > 0 && s.y < size.h));
  }
});

test("the words of a step are there while the picture rests and gone while it moves", () => {
  const last = STEPS.length - 1;
  STEPS.forEach((_, i) => {
    assert.equal(copyAt(i, i, last).opacity, 1);
    assert.equal(copyAt(i, i, last).shift, 0);
    for (let p = -1; p < last; p += 0.05) {
      const visible = STEPS.filter((_s, k) => copyAt(p, k, last).opacity > 0.05).length;
      assert.ok(visible <= 1, `two texts at ${p.toFixed(2)}`);
    }
  });
});

test("a kill runs up to its real time, counts the real seconds, and ends with every light where it was", () => {
  const n = siteNight();
  const reel = makeReel(n);
  assert.deepEqual(plugAt(reel, 1, null), { clockMs: Date.parse(at(60.5)), down: 0, dead: null, over: false });
  assert.equal(plugAt(reel, 0, null).clockMs, Date.parse(at(0)));
  const running = plugAt(reel, 1, RUN_UP_S / 2);
  assert.ok(running.clockMs > Date.parse(at(60.5)) && running.clockMs < Date.parse(at(240)));
  const dead = plugAt(reel, 1, RUN_UP_S + DOWN_S / 2);
  assert.equal(dead.down, 1);
  assert.ok(Math.abs((dead.dead ?? 0) - 15) < 0.01, "half of 30 seconds");
  const back = plugAt(reel, 1, RUN_UP_S + DOWN_S);
  assert.deepEqual([back.clockMs, back.down, back.dead, back.over], [Date.parse(at(240.5)), 0, null, false]);
  assert.ok(plugAt(reel, 1, RUN_UP_S + DOWN_S + 1).over);
  const field = fieldOf(14, WIDE, 0.5, 1);
  const before = nightAt(n.lights, Date.parse(at(240)), 0, 0, field);
  assert.deepEqual(nightAt(n.lights, back.clockMs, back.down, 0, field), before);
  const hollow = nightAt(n.lights, Date.parse(at(240)), 1, 0, field);
  assert.equal(hollow.filter((s) => s.hollow === 1).length, 5);
});

test("a new light is warm and a little larger, then white", () => {
  const field = fieldOf(14, WIDE, 0.5, 1);
  const lit = (minutes: number) => nightAt(siteNight().lights, Date.parse(at(minutes)), 0, 60_000, field)[0];
  assert.ok(lit(30).r > field.r && lit(30).colour[2] < 120);
  assert.deepEqual([lit(31).r, ...lit(31).colour], [field.r, ...LIT]);
  assert.deepEqual([...lit(29).colour], [...UNLIT]);
});

test("the recount adds the bugs the night's tests also catch, from left to right", () => {
  const n = siteNight();
  const field = fieldOf(14, WIDE, 0.5, 1);
  const end = nightAt(n.lights, Date.parse(at(360)), 0, 0, field);
  const later = bits(RECOUNT.later);
  assert.equal(recountAt(end, later, 0).extra, 0);
  assert.equal(recountAt(end, later, (6.5 / 14) * RECOUNT_S).extra, 1);
  const done = recountAt(end, later, RECOUNT_S + 1);
  assert.equal(done.extra, 2);
  assert.deepEqual([...done.sparks[7].colour], [...LIT]);
});

test("the notch gets the newest lights, oldest first", () => {
  const { lights } = siteNight();
  assert.deepEqual(newestAt(lights, Date.parse(at(160)), 3).map((l) => l.line), [2, 5, 6]);
  assert.deepEqual(newestAt(lights, Date.parse(at(10)), 3), []);
});

test("the spring of the app as CSS starts at 0, goes past 1 and settles there", () => {
  const stops = springEase(0.52, 0.78, 1).slice("linear(".length, -1).split(",").map(Number);
  assert.equal(stops[0], 0);
  assert.ok(Math.max(...stops) > 1.005 && Math.max(...stops) < 1.05);
  assert.ok(Math.abs(stops[stops.length - 1] - 1) < 0.005);
});
