import type { Night } from "../../src/report/night.ts";
import type { Recount } from "../../src/site/site-client.ts";
import { at, night } from "./night.ts";

/** The fixture night with a test that was sent back: light 1, caught 30 minutes in. */
export function siteNight(over: Partial<Night> = {}): Night {
  const n = night(over);
  const back = {
    key: n.lights[0].key, line: 1, pr: n.lights[0].pr, gate: 4, reason: "the new test does not kill the mutant",
    startedAt: at(25), at: at(27), advice: "Use <a> brace, then look again.", adviceAt: at(28), acceptedAt: at(30),
  };
  return { ...n, sentBack: over.sentBack ?? [back] };
}

/** 40 bugs, 14 got past. The recount catches lights 7 and 8 too. */
export const RECOUNT: Recount = {
  caught: 6, score: 80, file: "1".repeat(7) + "0".repeat(26) + "1".repeat(7), tested: `${"1".repeat(12)}00`, later: `${"0".repeat(6)}11${"0".repeat(6)}`,
};
