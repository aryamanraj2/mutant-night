import type { Light, Night } from "../../src/report/night.ts";
import { lastLine, lightText } from "../../src/report/words.ts";

export const T0 = Date.UTC(2026, 11, 22, 18, 30, 0);

/** The clock time `minutes` after midnight in India. */
export function at(minutes: number): string {
  return new Date(T0 + minutes * 60_000).toISOString();
}

export function light(over: Partial<Light> = {}): Light {
  const plain = {
    key: "a".repeat(64), line: 7, column: 1, source: "a && b", change: "a || b", mutator: "LogicalOperator",
    outcome: "open" as const, status: "survived" as const, at: null, pr: null, reason: null, why: null, ...over,
  };
  return { ...plain, text: lightText(plain, "Asia/Kolkata") };
}

export function caught(line: number, minutes: number, pr: number | null = line): Light {
  const url = pr === null ? null : `https://github.com/me/target/pull/${pr}`;
  return light({ key: String(line).padStart(64, "0"), line, outcome: "caught", status: "accepted", at: at(minutes), pr: url });
}

/** Six hours, two crashes, 14 lights: enough for two columns. */
export function night(over: Partial<Night> = {}): Night {
  const lights = over.lights ?? [
    caught(1, 30), caught(2, 90), caught(3, 200), caught(4, 300, null),
    light({ line: 5, outcome: "needs-you", status: "stuck", at: at(120), why: "judged", reason: "`x` is never read" }),
    light({ line: 6, outcome: "needs-you", status: "stuck", at: at(150), why: "stopped", reason: "Tirion failed 3 times: requested permission" }),
    light({ line: 7, status: "auditing", pr: "https://github.com/me/target/pull/77" }),
    ...Array.from({ length: 7 }, (_, i) => light({ line: 8 + i })),
  ];
  const demo = over.demo ?? false;
  const caughtCount = over.counts?.caught ?? 4;
  return {
    version: 1, demo, lastLine: lastLine(caughtCount, demo), generatedAt: at(361), timeZone: "Asia/Kolkata",
    target: { repo: "me/target", file: "lib/a.js", commit: "abc1234567890" },
    start: at(0), end: at(360), lights,
    crashes: [
      { at: at(60), backAt: at(60.5), stage: "auditing", by: "insomnia" },
      { at: at(240), backAt: at(240.5), stage: "hunting", by: "insomnia" },
    ],
    counts: { planted: 40, lights: lights.length, caught: 4, needsYou: 2, judged: 1, stopped: 1, open: 8, inProgress: 1, neverStarted: 7, rejected: 0 },
    score: { before: 65, after: 75 }, sentBack: [], acceptedTwice: 0, crossCheck: null, bestCatch: null, firstReportAt: null,
    log: { ok: true, events: 1628, head: "29f7d4e97c231e2c", error: null },
    ...over,
  };
}
