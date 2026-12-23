import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { clockAt, crashesBy, downAt, heatAt, makeReel, pourAt, spring } from "../src/report/lights.ts";
import type { Night } from "../src/report/night.ts";

// The apps draw the night with a Swift copy of lights.ts. golden.json holds the answers of the original, and
// apps/Lights/Tests checks the copy against them. After a change to lights.ts:
//   UPDATE_GOLDEN=1 node --test test/apps-golden.test.ts
const DIR = path.resolve(import.meta.dirname, "../apps/Lights/Tests/LightsTests");
const NIGHT = path.resolve(import.meta.dirname, "../runs/night2/night.json");

const round = (n: number): number => Number(n.toFixed(6));

function answers(night: Night) {
  const reel = makeReel(night);
  const steps = Array.from({ length: 161 }, (_, i) => (i / 160) * reel.duration);
  return {
    duration: round(reel.duration),
    litAt: reel.litAt.map((t) => (t === Infinity ? null : round(t))),
    plays: steps.map((play) => {
      const { killed, back } = crashesBy(reel, play);
      return { play, clock: round(clockAt(reel, play) / 1000), down: round(downAt(reel, play)), killed, back, heat: round(heatAt(reel.litAt.find((t) => t < play) ?? Infinity, play)) };
    }),
    springs: [[0.52, 0.78], [0.58, 0.8], [0.5, 0.86], [0.42, 1]].flatMap(([response, damping]) =>
      [-1, 0, 0.05, 0.1, 0.2, 0.35, 0.6, 1, 2, 9].map((t) => ({ t, response, damping, value: round(spring(t, response, damping)) }))),
    pours: [0, 0.2, 0.4, 0.8, 1.7].flatMap((since) => [0, 120, 400].map((distance) => ({ since, distance, value: round(pourAt(since, distance, 400)) }))),
  };
}

test("the apps' copy of the light maths is held to these answers", () => {
  const night = JSON.parse(fs.readFileSync(NIGHT, "utf8")) as Night;
  const golden = path.join(DIR, "golden.json");
  if (process.env.UPDATE_GOLDEN === "1") {
    fs.copyFileSync(NIGHT, path.join(DIR, "night.json"));
    fs.writeFileSync(golden, `${JSON.stringify(answers(night))}\n`);
  }
  assert.equal(fs.readFileSync(path.join(DIR, "night.json"), "utf8"), fs.readFileSync(NIGHT, "utf8"));
  assert.deepEqual(JSON.parse(fs.readFileSync(golden, "utf8")), answers(night));
});
