import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { SqliteMemoryStore } from "@future-agi/omega-core";

import { lessonText, lessonsFor, recallLessons, rememberFinished } from "../src/agents/lessons.ts";
import type { LessonDeps } from "../src/agents/lessons.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant, Store } from "../src/store/db.ts";

const DIFF = [
  "diff --git a/test/a.js b/test/a.js",
  "--- a/test/a.js",
  "+++ b/test/a.js",
  "@@ -1 +1,3 @@",
  " const x = 1;",
  "+assert.equal(x, 1);",
  "-old();",
  "+done();",
].join("\n");

const MUTANT = {
  key: "a".repeat(64),
  file: "src/a.js",
  line: 7,
  mutatorName: "EqualityOperator",
  replacement: "!==",
  status: "accepted",
} as Mutant;

test("lessonText for an accepted mutant names it, the rejections' first lines and the added lines", () => {
  assert.equal(
    lessonText(MUTANT, ["gate 1: no test\nlong detail", "gate 4: survived"], DIFF),
    [
      'EqualityOperator in src/a.js line 7, replaced with "!==".',
      "Rejected: gate 1: no test",
      "Rejected: gate 4: survived",
      "The accepted test added:",
      "assert.equal(x, 1);",
      "done();",
    ].join("\n"),
  );
});

test("lessonText for rejected and stuck mutants says no test was accepted", () => {
  for (const status of ["rejected", "stuck"] as const) {
    const text = lessonText({ ...MUTANT, status }, ["why"], DIFF);
    assert.ok(text.endsWith("Rejected: why\nNo test was accepted."), status);
    assert.ok(!text.includes("done();"));
  }
});

test("lessonText truncates each part and the whole, and keeps the ending", () => {
  const rejections = Array.from({ length: 7 }, (_, i) => `${i}${"r".repeat(300)}`);
  const diff = `@@ -0,0 +1 @@\n+${"d".repeat(900)}`;
  const text = lessonText({ ...MUTANT, replacement: "z".repeat(900) }, rejections, diff);
  assert.equal(text.length, 1200);
  assert.ok(text.endsWith(`The accepted test added:\n${"d".repeat(600)}`));
  assert.ok(!text.includes("z".repeat(200)));

  const short = lessonText({ ...MUTANT, status: "stuck" }, rejections, "");
  assert.ok(short.length <= 1200);
  assert.ok(short.includes(`Rejected: 0${"r".repeat(199)}\n`));
  assert.ok(!short.includes("r".repeat(200)));
  assert.ok(short.includes("Rejected: 4"));
  assert.ok(!short.includes("Rejected: 5"));
});

interface Setup {
  dir: string;
  store: Store;
  deps: LessonDeps;
  events: () => LogEvent[];
}

async function withLessons(fn: (setup: Setup) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-lessons-"));
  const store = openStore(path.join(dir, "state.db"));
  const log = openRunLog(dir);
  const deps: LessonDeps = { store, log, dbPath: path.join(dir, "lessons.db"), acceptedDiff: async () => DIFF };
  const events = () =>
    fs
      .readFileSync(path.join(dir, "events.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as LogEvent);
  try {
    await fn({ dir, store, deps, events });
  } finally {
    log.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

type End = "accepted" | "rejected" | "stuck" | "auditing" | "killed";

/** A mutant brought to `end`, sent back once on the way when `sentBack`. */
function mutantAt(store: Store, line: number, end: End, sentBack = true, mutatorName = "EqualityOperator"): Mutant {
  const { key } = store.enqueue({ repo: "r", commit: "c", file: "src/a.js", line, column: 1, mutatorName, replacement: "x" });
  store.transition(key, "tested");
  if (end === "killed") {
    return store.transition(key, "killed");
  }
  store.transition(key, "survived");
  store.transition(key, "hunting");
  store.transition(key, "auditing");
  if (sentBack) {
    store.sendBack(key, `gate 4: line ${line} survived`);
    if (end === "stuck") {
      return store.transition(key, "stuck", { reason: "gave up" });
    }
    store.transition(key, "auditing");
  }
  return end === "auditing" ? (store.get(key) as Mutant) : store.transition(key, end);
}

async function records(dbPath: string) {
  const memory = await SqliteMemoryStore.open(dbPath);
  try {
    return await memory.list("agent");
  } finally {
    memory.close();
  }
}

test("rememberFinished saves one lesson per finished, sent-back mutant, once", () =>
  withLessons(async ({ store, deps, events }) => {
    const saved = [mutantAt(store, 1, "accepted"), mutantAt(store, 2, "rejected"), mutantAt(store, 3, "stuck")];
    mutantAt(store, 4, "accepted", false);
    mutantAt(store, 5, "auditing");
    mutantAt(store, 6, "killed");

    assert.equal(await rememberFinished(deps), 3);
    assert.equal(await rememberFinished(deps), 0);

    const stored = await records(deps.dbPath);
    const keys = saved.map((m) => m.key).sort((a, b) => a.localeCompare(b));
    assert.deepEqual(stored.map((r) => String(r.metadata?.key)).sort((a, b) => a.localeCompare(b)), keys);
    const stuck = stored.find((r) => r.metadata?.key === saved[2].key);
    assert.ok(stuck);
    assert.equal(stuck.agentId, "coach");
    assert.equal(stuck.scope, "agent");
    assert.equal(stuck.importance, 0.8);
    assert.deepEqual(stuck.tags, ["lesson", "EqualityOperator"]);
    assert.deepEqual(stuck.metadata, { key: saved[2].key, status: "stuck" });
    assert.match(stuck.content, /Rejected: gate 4: line 3 survived\nRejected: gave up\nNo test was accepted\.$/);

    const logged = events().filter((e) => e.type === "coach.lesson");
    assert.equal(logged.length, 3);
    const event = logged.find((e) => e.data.key === saved[2].key);
    assert.equal(event?.agent, "coach");
    assert.equal(event?.message, `mutant ${saved[2].key.slice(0, 8)}: lesson saved (stuck)`);
    assert.deepEqual(event?.data, { key: saved[2].key, status: "stuck" });
  }));

test("a new process on the same file saves nothing twice", () =>
  withLessons(async ({ dir, store, deps }) => {
    mutantAt(store, 1, "accepted");
    assert.equal(await rememberFinished(deps), 1);
    const log = openRunLog(dir);
    const reopened = openStore(path.join(dir, "state.db"));
    try {
      assert.equal(await rememberFinished({ ...deps, store: reopened, log }), 0);
    } finally {
      reopened.close();
      log.close();
    }
    assert.equal((await records(deps.dbPath)).length, 1);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("recallLessons puts the same mutator first, returns at most 3 and never the mutant's own", () =>
  withLessons(async ({ store, deps }) => {
    for (const line of [1, 2, 3, 4]) {
      mutantAt(store, line, "rejected", true, "StringLiteral");
    }
    const same = mutantAt(store, 5, "accepted", true, "ArithmeticOperator");
    const current = mutantAt(store, 6, "auditing", true, "ArithmeticOperator");

    const found = await recallLessons(deps, current);
    assert.equal(found.length, 3);
    assert.match(found[0], /^ArithmeticOperator in src\/a\.js line 5,/);

    const own = await recallLessons(deps, same);
    assert.ok(own.length <= 3);
    assert.ok(own.every((text) => !text.includes("line 5,")));
  }));

test("recallLessons on an empty store gives an empty list", () =>
  withLessons(async ({ store, deps }) => {
    assert.deepEqual(await recallLessons(deps, mutantAt(store, 1, "auditing")), []);
  }));

test("lessonsFor turns a failure into a log line and no lessons", () =>
  withLessons(async ({ store, deps, events }) => {
    mutantAt(store, 1, "accepted");
    const current = mutantAt(store, 2, "auditing");
    const broken = { ...deps, acceptedDiff: () => Promise.reject(new Error("no such branch")) };
    assert.deepEqual(await lessonsFor(broken, current), []);
    const [event] = events();
    assert.equal(event.type, "coach.lessons_skipped");
    assert.deepEqual(event.data, { key: current.key, reason: "no such branch" });
    assert.equal((await records(deps.dbPath)).length, 0);
  }));
