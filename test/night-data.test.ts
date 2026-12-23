import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openRunLog } from "../src/log/runlog.ts";
import type { RunLog } from "../src/log/runlog.ts";
import { buildNight, parseBestCatch, parseCrossCheck } from "../src/report/night.ts";
import type { Night } from "../src/report/night.ts";
import { openStore } from "../src/store/db.ts";
import type { MutantStatus, Store } from "../src/store/db.ts";

const START = Date.UTC(2026, 11, 22, 18, 30, 0);
const PATHS: Partial<Record<MutantStatus, MutantStatus[]>> = {
  killed: ["tested", "killed"],
  survived: ["tested", "survived"],
  auditing: ["tested", "survived", "hunting", "auditing"],
  accepted: ["tested", "survived", "hunting", "auditing", "accepted"],
  rejected: ["tested", "survived", "hunting", "auditing", "rejected"],
  stuck: ["tested", "survived", "hunting", "stuck"],
};

interface Bench {
  dir: string;
  store: Store;
  log: RunLog;
  add: (line: number, status: MutantStatus, reason?: string, repo?: string) => string;
  night: (originals?: Record<string, string>) => Night;
}

/** One log event per minute from midnight in India. */
function withNight(fn: (bench: Bench) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-night-"));
  let tick = 0;
  const store = openStore(path.join(dir, "state.db"));
  const log = openRunLog(dir, { now: () => new Date(START + tick++ * 60_000) });
  const add: Bench["add"] = (line, status, reason, repo = "me/target") => {
    const { key } = store.enqueue({ repo, commit: "abc1234567", file: "lib/a.js", line, column: 1, mutatorName: "M", replacement: "false" });
    for (const step of PATHS[status] ?? []) {
      store.transition(key, step, step === "stuck" && reason !== undefined ? { reason } : {});
    }
    return key;
  };
  const night: Bench["night"] = (originals = {}) =>
    buildNight(store, dir, {
      timeZone: "Asia/Kolkata",
      now: () => new Date("2026-12-23T01:00:00.000Z"),
      original: (key) => originals[key],
    });
  try {
    fn({ dir, store, log, add, night });
  } finally {
    log.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("an empty night has no lights and an unverified log", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-night-"));
  const store = openStore(path.join(dir, "state.db"));
  try {
    const night = buildNight(store, dir);
    assert.deepEqual(night.lights, []);
    assert.equal(night.target, null);
    assert.equal(night.start, null);
    assert.equal(night.end, null);
    assert.equal(night.demo, false);
    assert.equal(night.log.ok, false);
    assert.ok(night.timeZone.length > 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("one light per surviving mutant, in file order, with outcome, time and reason", () => {
  withNight(({ log, add, night }) => {
    add(1, "killed");
    const stopped = add(50, "stuck", "Tirion failed 3 times: requested permission");
    const judged = add(40, "stuck", "equivalent: the value is never read");
    const caught = add(30, "accepted");
    add(20, "survived");
    add(10, "auditing");
    add(5, "rejected");
    log.append("watchdog", "watchdog.started", "go");
    log.append("auditor", "audit.accepted", "yes", { key: caught, merged: true });
    log.append("hunter", "hunt.stuck", "no", { key: judged });
    log.append("watchdog", "watchdog.deadline", "over");
    log.append("reporter", "report.written", "written");
    const n = night({ [caught]: "a  ===\n  b" });
    assert.deepEqual(n.lights.map((l) => l.line), [5, 10, 20, 30, 40, 50]);
    assert.deepEqual(n.lights.map((l) => l.outcome), ["open", "open", "open", "caught", "needs-you", "needs-you"]);
    assert.deepEqual(n.lights.map((l) => l.why), [null, null, null, null, "judged", "stopped"]);
    assert.equal(n.lights[3].source, "a === b");
    assert.equal(n.lights[2].source, null);
    assert.equal(n.lights[3].at, "2026-12-22T18:31:00.000Z");
    assert.equal(n.lights[2].at, null);
    assert.equal(n.lights[4].at, "2026-12-22T18:32:00.000Z");
    assert.equal(n.lights[4].reason, "the value is never read");
    // No hunt.stuck event for this one: the store's own time is used.
    assert.equal(n.lights[5].key, stopped);
    assert.ok(n.lights[5].at !== null);
    assert.deepEqual(n.counts, {
      planted: 7, lights: 6, caught: 1, needsYou: 2, judged: 1, stopped: 1, open: 3, inProgress: 1, neverStarted: 1, rejected: 1,
    });
    assert.deepEqual(n.score, { before: 14.3, after: 28.6 });
    assert.equal(n.start, "2026-12-22T18:30:00.000Z");
    assert.equal(n.end, "2026-12-22T18:33:00.000Z");
    assert.equal(n.firstReportAt, "2026-12-22T18:34:00.000Z");
    assert.equal(n.log.ok, true);
    assert.equal(n.demo, false);
  });
});

test("crashes: Insomnia, a death nobody planned, a new watchdog, and one that never came back", () => {
  withNight(({ log, night }) => {
    log.append("watchdog", "watchdog.started", "go"); // :00
    log.append("system", "crew.resumed", "not after a crash"); // :01
    log.append("chaos", "chaos.kill", "bang"); // :02
    log.append("system", "crew.resumed", "back", { stage: "auditing" }); // :03
    log.append("watchdog", "crew.restarted", "died"); // :04
    log.append("system", "crew.resumed", "back"); // :05
    log.append("hunter", "hunt.done", "last sign of life"); // :06
    log.append("watchdog", "watchdog.started", "again"); // :07
    log.append("system", "crew.resumed", "back"); // :08
    log.append("chaos", "chaos.kill", "bang"); // :09
    assert.deepEqual(night().crashes, [
      { at: "2026-12-22T18:32:00.000Z", backAt: "2026-12-22T18:33:00.000Z", stage: "auditing", by: "insomnia" },
      { at: "2026-12-22T18:34:00.000Z", backAt: "2026-12-22T18:35:00.000Z", stage: null, by: "other" },
      { at: "2026-12-22T18:36:00.000Z", backAt: "2026-12-22T18:38:00.000Z", stage: null, by: "other" },
      { at: "2026-12-22T18:39:00.000Z", backAt: null, stage: null, by: "insomnia" },
    ]);
  });
});

test("a stopped watchdog started again is a crash, a new shift after a finished one is not", () => {
  withNight(({ log, night }) => {
    log.append("watchdog", "watchdog.started", "go"); // :00
    log.append("watchdog", "watchdog.stopped", "the terminal was closed"); // :01
    log.append("reporter", "report.written", "written"); // :02
    log.append("watchdog", "watchdog.started", "again"); // :03
    log.append("system", "crew.resumed", "back", { stage: "hunting" }); // :04
    log.append("watchdog", "watchdog.done", "over"); // :05
    log.append("reporter", "report.written", "written"); // :06
    log.append("watchdog", "watchdog.started", "nothing left to do"); // :07
    log.append("system", "crew.resumed", "all finished", { stage: "finished" }); // :08
    assert.deepEqual(night().crashes, [
      { at: "2026-12-22T18:31:00.000Z", backAt: "2026-12-22T18:34:00.000Z", stage: "hunting", by: "other" },
    ]);
  });
});

test("a sent-back test carries its whole story, and a second try is not an acceptance twice", () => {
  withNight(({ log, add, night }) => {
    const key = add(7, "accepted");
    log.append("system", "unit.started", "start", { key });
    log.append("auditor", "audit.sent_back", "back", { key, gate: 4, reason: "gate 4: the new test does not kill the mutant" });
    log.append("coach", "coach.brief", "tip", { key, brief: "Try an empty input." });
    log.append("auditor", "audit.accepted", "yes", { key });
    const lone = "f".repeat(64);
    log.append("auditor", "audit.sent_back", "gate 2: cheating", { key: lone });
    const n = night();
    assert.deepEqual(n.sentBack[0], {
      key,
      line: 7,
      pr: null,
      gate: 4,
      reason: "the new test does not kill the mutant",
      startedAt: "2026-12-22T18:30:00.000Z",
      at: "2026-12-22T18:31:00.000Z",
      advice: "Try an empty input.",
      adviceAt: "2026-12-22T18:32:00.000Z",
      acceptedAt: "2026-12-22T18:33:00.000Z",
    });
    assert.deepEqual(n.sentBack[1], {
      key: lone, line: 0, pr: null, gate: 0, reason: "cheating", startedAt: null, at: "2026-12-22T18:34:00.000Z", advice: null, adviceAt: null, acceptedAt: null,
    });
    assert.equal(n.acceptedTwice, 0);
    log.append("auditor", "audit.accepted", "again", { key });
    assert.equal(night().acceptedTwice, 1);
  });
});

test("the practice crew is marked as a demo", () => {
  withNight(({ add, night }) => {
    add(1, "accepted", undefined, "fake/repo");
    assert.equal(night().demo, true);
  });
});

test("very long code is cut", () => {
  withNight(({ add, night }) => {
    const key = add(1, "survived");
    const source = night({ [key]: "x".repeat(999) }).lights[0].source ?? "";
    assert.equal(source.length, 240);
    assert.ok(source.endsWith("…"));
  });
});

const CROSS = `bash 5.3
accepted tests: 168
isMatch calls recorded: 176

confirmed (bash gives the same answer to every question we could ask): 34
differs by a known rule: 12
may lock in a bug: 0
not checkable: 122
missing test file: 0

differs by a known rule: mutant-019a8cb6.js
`;

test("the cross-examination totals are read from its text, and anything else is null", () => {
  assert.deepEqual(parseCrossCheck(CROSS), { confirmed: 34, knownRule: 12, suspicious: 0, notCheckable: 122 });
  assert.equal(parseCrossCheck(undefined), null);
  assert.equal(parseCrossCheck("confirmed: many\n"), null);
  assert.equal(parseCrossCheck(CROSS.replace("may lock in a bug: 0\n", "")), null);
});

test("best-catch.json counts only when it is complete and names a caught light", () => {
  withNight(({ dir, add, night }) => {
    const key = add(3, "accepted");
    const open = add(4, "survived");
    const good = { key, removed: "return 1;", call: "f()", before: "1", after: "undefined", commit: "abc1234", originalTests: 9, originalFailures: 0, crewTestFailures: 1 };
    fs.writeFileSync(path.join(dir, "best-catch.json"), JSON.stringify(good));
    fs.writeFileSync(path.join(dir, "cross-examination.txt"), CROSS);
    const n = night();
    assert.deepEqual(n.bestCatch, good);
    assert.equal(n.crossCheck?.confirmed, 34);
    for (const bad of ["{", "null", "7", JSON.stringify({ ...good, key: open }), JSON.stringify({ ...good, call: 4 }), JSON.stringify({ ...good, originalTests: "9" })]) {
      assert.equal(parseBestCatch(bad, n.lights), null, bad);
    }
    assert.equal(parseBestCatch(undefined, n.lights), null);
  });
});
