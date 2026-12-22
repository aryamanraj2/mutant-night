import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openRunLog } from "../src/log/runlog.ts";
import type { RunLog } from "../src/log/runlog.ts";
import { buildReport } from "../src/report/data.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant, MutantStatus, Store } from "../src/store/db.ts";

const PATHS: Record<MutantStatus, MutantStatus[]> = {
  queued: [],
  tested: ["tested"],
  killed: ["tested", "killed"],
  survived: ["tested", "survived"],
  hunting: ["tested", "survived", "hunting"],
  auditing: ["tested", "survived", "hunting", "auditing"],
  accepted: ["tested", "survived", "hunting", "auditing", "accepted"],
  rejected: ["tested", "survived", "hunting", "auditing", "rejected"],
  stuck: ["tested", "survived", "hunting", "stuck"],
};

interface Night {
  dir: string;
  store: Store;
  log: RunLog;
  eventsFile: string;
}

// A half-hour offset, so a UTC time cannot pass for a local one.
process.env.TZ = "Asia/Kolkata";

const START = Date.UTC(2026, 11, 20, 1, 0, 0);

function withNight(fn: (night: Night) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-report-"));
  let tick = 0;
  const store = openStore(path.join(dir, "state.db"));
  // One event per minute, so timestamps are predictable.
  const log = openRunLog(dir, { now: () => new Date(START + tick++ * 60_000) });
  try {
    fn({ dir, store, log, eventsFile: path.join(dir, "events.jsonl") });
  } finally {
    log.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function addMutant(store: Store, line: number, status: MutantStatus, column = 1, file = "lib/a.js"): Mutant {
  const { key } = store.enqueue({
    repo: "me/target",
    commit: "abc1234567",
    file,
    line,
    column,
    mutatorName: "ConditionalExpression",
    replacement: "false",
  });
  for (const step of PATHS[status]) {
    store.transition(key, step, step === "stuck" ? { reason: "no test found" } : {});
  }
  return store.get(key) as Mutant;
}

const fixedNow = () => new Date("2026-12-20T07:30:00.000Z");

test("an empty store and a missing events file give an empty, honest report", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-report-"));
  const store = openStore(path.join(dir, "state.db"));
  try {
    const data = buildReport(store, path.join(dir, "events.jsonl"), { now: fixedNow });
    assert.equal(data.generatedAt, "2026-12-20T07:30:00.000Z");
    assert.equal(data.target, null);
    assert.deepEqual(data.window, { start: null, end: null });
    assert.deepEqual(data.score, { before: null, after: null });
    assert.equal(data.scariest, null);
    assert.deepEqual(data.accepted, []);
    assert.deepEqual(data.rejections, []);
    assert.deepEqual(data.needsYou, []);
    assert.deepEqual(data.timeline, []);
    assert.equal(data.night.ended, null);
    assert.equal(data.counts.queued, 0);
    assert.deepEqual(data.log, { ok: false, events: 0, head: null, error: "no events file" });
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the score counts killed against everything that survived Stryker", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 1, "killed");
    addMutant(store, 2, "killed");
    addMutant(store, 3, "accepted");
    addMutant(store, 4, "rejected");
    addMutant(store, 5, "survived");
    addMutant(store, 6, "queued");
    addMutant(store, 7, "tested");
    const data = buildReport(store, eventsFile);
    // killed 2, survived Stryker 3 (accepted, rejected, survived); queued and tested do not count.
    assert.equal(data.score.before, 40);
    assert.equal(data.score.after, 60);
    assert.deepEqual(data.target, { repo: "me/target", file: "lib/a.js", commit: "abc1234567" });
    assert.equal(data.counts.killed, 2);
    assert.equal(data.counts.queued, 1);
  });
});

test("the score is one decimal and null when nothing was tested", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 1, "queued");
    addMutant(store, 2, "tested");
    assert.deepEqual(buildReport(store, eventsFile).score, { before: null, after: null });
    addMutant(store, 3, "killed");
    addMutant(store, 4, "hunting");
    addMutant(store, 5, "stuck");
    const score = buildReport(store, eventsFile).score;
    assert.equal(score.before, 33.3);
    assert.equal(score.after, 33.3);
  });
});

test("scariest prefers accepted, then stuck, then rejected, then survived, then the lowest position", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 1, "survived");
    addMutant(store, 2, "rejected");
    addMutant(store, 3, "stuck");
    const pickOf = () => buildReport(store, eventsFile).scariest;
    assert.equal(pickOf()?.line, 3);
    addMutant(store, 20, "accepted", 9);
    addMutant(store, 20, "accepted", 3);
    addMutant(store, 30, "accepted");
    const scariest = pickOf();
    assert.equal(scariest?.line, 20);
    assert.equal(scariest?.column, 3);
    assert.equal(scariest?.status, "accepted");
  });
});

test("scariest falls back through rejected and survived", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 5, "survived");
    assert.equal(buildReport(store, eventsFile).scariest?.line, 5);
    addMutant(store, 9, "rejected");
    assert.equal(buildReport(store, eventsFile).scariest?.line, 9);
  });
});

test("the sentence quotes the original code when it is known and names the mutator when not", () => {
  withNight(({ store, log, eventsFile }) => {
    const m = addMutant(store, 7, "accepted");
    log.append("auditor", "audit.accepted", "accepted", { key: m.key });
    const plain = buildReport(store, eventsFile).scariest;
    assert.equal(
      plain?.sentence,
      "If anyone changed line 7 of lib/a.js (ConditionalExpression → `false`), every test would still have passed. " +
        "Tirion's new test catches it now (fixed at 06:30).",
    );
    assert.equal(plain?.fixedAt, "2026-12-20T01:00:00.000Z");
    const quoted = buildReport(store, eventsFile, {
      original: () => "val && typeof val === 'object'",
    }).scariest;
    assert.equal(
      quoted?.sentence,
      "If anyone replaced `val && typeof val === 'object'` on line 7 of lib/a.js with `false`, " +
        "every test would still have passed. Tirion's new test catches it now (fixed at 06:30).",
    );
    const undefinedOriginal = buildReport(store, eventsFile, { original: () => undefined }).scariest;
    assert.equal(undefinedOriginal?.sentence, plain?.sentence);
  });
});

test("a survivor nobody caught says so, and an accepted one with no event has no time", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 4, "survived");
    const open = buildReport(store, eventsFile).scariest;
    assert.ok(open?.sentence.endsWith("Nobody has caught it yet."));
    assert.equal(open?.fixedAt, null);
    addMutant(store, 3, "accepted");
    const done = buildReport(store, eventsFile).scariest;
    assert.ok(done?.sentence.endsWith("Tirion's new test catches it now."));
    assert.equal(done?.fixedAt, null);
  });
});

test("accepted mutants carry the time of their audit.accepted event", () => {
  withNight(({ store, log, eventsFile }) => {
    const a = addMutant(store, 1, "accepted");
    const b = addMutant(store, 2, "accepted");
    log.append("saboteur", "scan.done", "scan", { total: 2 });
    log.append("auditor", "audit.accepted", "accepted a", { key: a.key });
    const data = buildReport(store, eventsFile);
    assert.deepEqual(
      data.accepted.map((m) => [m.key, m.at]),
      [
        [a.key, "2026-12-20T01:01:00.000Z"],
        [b.key, null],
      ],
    );
    assert.equal(data.accepted[0].short, a.key.slice(0, 8));
  });
});

test("rejections are listed in log order, including a mutant that was accepted later", () => {
  withNight(({ store, log, eventsFile }) => {
    const m = addMutant(store, 1, "accepted");
    const other = addMutant(store, 2, "rejected");
    log.append("auditor", "audit.rejected", "first", { key: m.key, gate: 3, reason: "test is flaky" });
    log.append("auditor", "audit.rejected", "second", { key: other.key, gate: 5, reason: "touches src" });
    log.append("auditor", "audit.accepted", "accepted", { key: m.key });
    log.append("auditor", "audit.rejected", "odd", { reason: 5 });
    const rejections = buildReport(store, eventsFile).rejections;
    assert.deepEqual(
      rejections.map((r) => [r.short, r.gate, r.reason]),
      [
        [m.key.slice(0, 8), 3, "test is flaky"],
        [other.key.slice(0, 8), 5, "touches src"],
        ["", 0, "odd"],
      ],
    );
    assert.equal(rejections[0].at, "2026-12-20T01:00:00.000Z");
  });
});

test("stuck mutants need you", () => {
  withNight(({ store, eventsFile }) => {
    addMutant(store, 1, "killed");
    addMutant(store, 2, "stuck");
    const needs = buildReport(store, eventsFile).needsYou;
    assert.equal(needs.length, 1);
    assert.equal(needs[0].reason, "no test found");
  });
});

test("repeatedSteps counts every hunt.done and audit.accepted beyond the first per key", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("hunter", "hunt.done", "one", { key: "aaa" });
    log.append("hunter", "hunt.done", "one again", { key: "aaa" });
    log.append("hunter", "hunt.done", "one more", { key: "aaa" });
    log.append("hunter", "hunt.done", "two", { key: "bbb" });
    log.append("hunter", "hunt.done", "no key", {});
    log.append("hunter", "hunt.done", "no key", {});
    log.append("auditor", "audit.accepted", "a", { key: "aaa" });
    log.append("auditor", "audit.accepted", "a again", { key: "aaa" });
    assert.equal(buildReport(store, eventsFile).night.repeatedSteps, 3);
  });
});

test("a hunt after a send-back is a second try, not a repeated step; a real repeat still is", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("hunter", "hunt.done", "one", { key: "aaa" });
    log.append("auditor", "audit.sent_back", "back", { key: "aaa" });
    log.append("hunter", "hunt.done", "second try", { key: "aaa" });
    log.append("hunter", "hunt.done", "one", { key: "bbb" });
    log.append("hunter", "hunt.done", "repeat", { key: "bbb" });
    const night = buildReport(store, eventsFile).night;
    assert.equal(night.repeatedSteps, 1);
    assert.equal(night.sentBack, 1);
  });
});

test("chaos, restarts, resumes, orphans and the end of the night are counted", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("watchdog", "watchdog.started", "start");
    log.append("chaos", "chaos.kill", "kill", { kill: 1, pid: 10, afterMs: 5 });
    log.append("chaos", "chaos.kill", "kill", { kill: 2, pid: 11, afterMs: 6 });
    log.append("watchdog", "crew.restarted", "restart", { signal: "SIGKILL", code: null, restarts: 1 });
    log.append("crew", "crew.resumed", "resume", { done: 1, total: 5 });
    log.append("crew", "crew.resumed", "resume", { done: 2, total: 5 });
    log.append("hunter", "hunt.orphan_killed", "orphan", { key: "k" });
    log.append("watchdog", "watchdog.deadline", "deadline");
    log.append("watchdog", "watchdog.done", "done");
    log.append("watchdog", "watchdog.deadline", "later");
    log.append("crew", "something.else", "after");
    const data = buildReport(store, eventsFile);
    assert.deepEqual(data.night, {
      chaosKills: 2,
      restarts: 1,
      resumes: 2,
      orphansKilled: 1,
      repeatedSteps: 0,
      sentBack: 0,
      coached: 0,
      lessons: 0,
      merged: 0,
      ended: "watchdog.deadline",
    });
    assert.deepEqual(data.window, { start: "2026-12-20T01:00:00.000Z", end: "2026-12-20T01:10:00.000Z" });
  });
});

test("night.lessons counts the saved lessons, not the skipped recalls", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("coach", "coach.lesson", "one", { key: "a", status: "accepted" });
    log.append("coach", "coach.lessons_skipped", "none", { key: "b", reason: "broken" });
    log.append("coach", "coach.lesson", "two", { key: "c", status: "stuck" });
    assert.equal(buildReport(store, eventsFile).night.lessons, 2);
  });
});

test("night.coached counts the Coach's briefs, not the skips", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("coach", "coach.brief", "one", { key: "a", brief: "x" });
    log.append("coach", "coach.skipped", "none", { key: "b", reason: "busy" });
    log.append("coach", "coach.brief", "two", { key: "c", brief: "y" });
    assert.equal(buildReport(store, eventsFile).night.coached, 2);
  });
});

test("night.merged counts only accepted mutants whose PR was merged", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("auditor", "audit.accepted", "merged", { key: "a", merged: true });
    log.append("auditor", "audit.accepted", "left open", { key: "b", merged: false });
    log.append("auditor", "audit.accepted", "auto-merge off", { key: "c" });
    log.append("auditor", "other", "not an acceptance", { key: "d", merged: true });
    assert.equal(buildReport(store, eventsFile).night.merged, 1);
  });
});

test("a night that never ended has ended: null", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("watchdog", "watchdog.started", "start");
    assert.equal(buildReport(store, eventsFile).night.ended, null);
  });
});

test("a verified log reports its event count and head", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("a", "x.one", "1");
    log.append("a", "x.two", "2");
    const data = buildReport(store, eventsFile);
    assert.deepEqual(data.log, { ok: true, events: 2, head: log.headHash(), error: null });
  });
});

test("a tampered events file is reported, not thrown, and the timeline still shows its events", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("a", "x.one", "first");
    log.append("a", "x.two", "second");
    log.append("a", "x.three", "third");
    const lines = fs.readFileSync(eventsFile, "utf8").split("\n");
    lines[1] = lines[1].replace("second", "SECOND");
    lines.splice(2, 0, "not json", "42", '{"ts":1}');
    fs.writeFileSync(eventsFile, lines.join("\n"));
    const data = buildReport(store, eventsFile);
    assert.equal(data.log.ok, false);
    assert.equal(data.log.events, 1);
    assert.equal(data.log.head, null);
    assert.equal(data.log.error, "line 2: hash mismatch");
    assert.deepEqual(
      data.timeline.map((e) => e.message),
      ["first", "SECOND", "third"],
    );
  });
});

test("an unknown event type lands in the timeline", () => {
  withNight(({ store, log, eventsFile }) => {
    log.append("mystery", "weird.thing", "something odd happened", { a: 1 });
    const data = buildReport(store, eventsFile);
    assert.deepEqual(data.timeline, [
      { ts: "2026-12-20T01:00:00.000Z", agent: "mystery", type: "weird.thing", message: "something odd happened" },
    ]);
    assert.equal(data.log.ok, true);
  });
});

test("events with missing fields are tolerated", () => {
  withNight(({ store, eventsFile }) => {
    fs.writeFileSync(
      eventsFile,
      [
        JSON.stringify({ ts: "2026-12-20T01:00:00.000Z", type: "bare.event" }),
        JSON.stringify({ ts: "2026-12-20T01:01:00.000Z", type: "hunt.done", agent: "h", message: "m", data: null }),
      ].join("\n") + "\n",
    );
    const data = buildReport(store, eventsFile);
    assert.equal(data.log.ok, false);
    assert.deepEqual(
      data.timeline.map((e) => [e.agent, e.message]),
      [
        ["", ""],
        ["h", "m"],
      ],
    );
  });
});

test("an unreadable events path is reported as a log error", () => {
  withNight(({ dir, store }) => {
    const data = buildReport(store, dir);
    assert.equal(data.log.ok, false);
    assert.equal(data.log.events, 0);
    assert.ok(data.log.error !== null && data.log.error.length > 0);
    assert.deepEqual(data.timeline, []);
  });
});
