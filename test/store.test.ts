import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  IllegalTransitionError,
  MUTANT_STATUSES,
  TERMINAL_STATUSES,
  TRANSITIONS,
  mutantKey,
  openStore,
} from "../src/store/db.ts";
import type { MutantInput, MutantStatus } from "../src/store/db.ts";

const base: MutantInput = {
  repo: "aryamanraj2/picomatch",
  commit: "abc123",
  file: "lib/parse.js",
  line: 10,
  column: 4,
  mutatorName: "ConditionalExpression",
  replacement: "true",
};

function withLine(line: number): MutantInput {
  return { ...base, line };
}

test("sendBack changes everything in one step, is refused elsewhere, is counted, and accept clears the reason", () => {
  const store = openStore(":memory:");
  const { key } = store.enqueue(base);
  const refused = () => assert.throws(() => store.sendBack(key, "no"), IllegalTransitionError);
  refused(); // queued
  for (const status of ["tested", "survived", "hunting"] as const) {
    store.transition(key, status);
    refused();
  }
  store.bumpAttempts(key);
  store.transition(key, "auditing", { tirionSessionId: "s1" });
  store.setPrUrl(key, "https://example.test/pr/1");
  assert.equal(store.sendBacks(key), 0);

  const row = store.sendBack(key, "gate 4: survived");
  assert.equal(row.status, "hunting");
  assert.equal(row.reason, "gate 4: survived");
  assert.equal(row.attempts, 2);
  assert.equal(row.prUrl, null);
  assert.equal(row.tirionSessionId, null);
  assert.equal(store.sendBacks(key), 1);
  assert.equal(store.history(key).at(-1)?.reason, "gate 4: survived");
  refused();

  store.transition(key, "auditing");
  assert.equal(store.transition(key, "accepted").reason, null);
  refused();
  assert.throws(() => store.sendBack("missing", "no"), /unknown mutant/);
  store.close();
});

test("sendBack is refused from killed, rejected and stuck", () => {
  const store = openStore(":memory:");
  const paths = [
    ["tested", "killed"],
    ["tested", "survived", "hunting", "auditing", "rejected"],
    ["tested", "survived", "hunting", "stuck"],
  ] as const;
  for (const [line, statuses] of paths.entries()) {
    const { key } = store.enqueue(withLine(line + 1));
    for (const status of statuses) {
      store.transition(key, status);
    }
    assert.throws(() => store.sendBack(key, "no"), IllegalTransitionError);
    assert.equal(store.sendBacks(key), 0);
  }
  store.close();
});

test("constants describe the lifecycle", () => {
  assert.equal(MUTANT_STATUSES.length, 9);
  assert.deepEqual([...TERMINAL_STATUSES], ["killed", "accepted", "rejected", "stuck"]);
  for (const s of TERMINAL_STATUSES) {
    assert.deepEqual(TRANSITIONS[s], []);
  }
});

test("mutantKey is stable 64-char hex and sensitive to every field", () => {
  const k = mutantKey(base);
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(mutantKey({ ...base }), k);
  const variants: MutantInput[] = [
    { ...base, repo: "other/repo" },
    { ...base, commit: "def456" },
    { ...base, file: "lib/other.js" },
    { ...base, line: 11 },
    { ...base, column: 5 },
    { ...base, mutatorName: "StringLiteral" },
    { ...base, replacement: "false" },
  ];
  const keys = new Set([k, ...variants.map(mutantKey)]);
  assert.equal(keys.size, 8);
});

test("mutantKey keeps its value without an end position and includes the end position when complete", () => {
  const expected = "5b62fca7b91c29c32c9cd3f476e330af0a43f475269456e9e365e47c683c795a";
  assert.equal(mutantKey(base), expected);
  const endA = mutantKey({ ...base, endLine: 11, endColumn: 9 });
  const endB = mutantKey({ ...base, endLine: 11, endColumn: 12 });
  assert.notEqual(endA, expected);
  assert.notEqual(endB, expected);
  assert.notEqual(endA, endB);
  assert.equal(mutantKey({ ...base, endLine: 11 }), expected);
  assert.equal(mutantKey({ ...base, endColumn: 9 }), expected);
});

test("end positions are stored, and null when absent", () => {
  const store = openStore(":memory:");
  const without = store.enqueue(base);
  assert.equal(without.endLine, null);
  assert.equal(without.endColumn, null);
  const withEnd = store.enqueue({ ...base, line: 20, endLine: 21, endColumn: 7 });
  assert.equal(withEnd.endLine, 21);
  assert.equal(withEnd.endColumn, 7);
  assert.equal(store.get(withEnd.key)?.endLine, 21);
  store.close();
});

test("enqueue returns a queued row and is idempotent", () => {
  const store = openStore(":memory:");
  const first = store.enqueue(base);
  assert.equal(first.status, "queued");
  assert.equal(first.attempts, 0);
  assert.equal(first.reason, null);
  assert.equal(first.tirionSessionId, null);
  assert.equal(first.prUrl, null);
  assert.equal(first.key, mutantKey(base));
  assert.equal(first.column, base.column);
  assert.equal(first.commit, base.commit);
  const second = store.enqueue(base);
  assert.deepEqual(second, first);
  assert.equal(second.createdAt, first.createdAt);
  assert.equal(store.countByStatus().queued, 1);
  assert.equal(store.get(first.key)?.key, first.key);
  assert.equal(store.get("missing"), undefined);
  store.close();
});

test("happy path queued -> accepted records 5 transitions in order", () => {
  const store = openStore(":memory:");
  const { key } = store.enqueue(base);
  const path5: MutantStatus[] = ["tested", "survived", "hunting", "auditing", "accepted"];
  for (const to of path5) {
    assert.equal(store.transition(key, to).status, to);
  }
  const history = store.history(key);
  assert.equal(history.length, 5);
  assert.deepEqual(
    history.map((h) => [h.from, h.to]),
    [
      ["queued", "tested"],
      ["tested", "survived"],
      ["survived", "hunting"],
      ["hunting", "auditing"],
      ["auditing", "accepted"],
    ],
  );
  assert.ok(history.every((h) => h.mutantKey === key && h.reason === null));
  store.close();
});

test("killed path and stuck path", () => {
  const store = openStore(":memory:");
  const killed = store.enqueue(withLine(1)).key;
  store.transition(killed, "tested");
  assert.equal(store.transition(killed, "killed").status, "killed");

  const stuck = store.enqueue(withLine(2)).key;
  for (const to of ["tested", "survived", "hunting"] as const) {
    store.transition(stuck, to);
  }
  const result = store.transition(stuck, "stuck", { reason: "no test after 3 attempts" });
  assert.equal(result.status, "stuck");
  assert.equal(result.reason, "no test after 3 attempts");
  assert.equal(store.history(stuck).at(-1)?.reason, "no test after 3 attempts");
  store.close();
});

test("illegal moves throw and change nothing", () => {
  const store = openStore(":memory:");
  const queued = store.enqueue(withLine(1)).key;
  const killed = store.enqueue(withLine(2)).key;
  store.transition(killed, "tested");
  store.transition(killed, "killed");
  const accepted = store.enqueue(withLine(3)).key;
  for (const to of ["tested", "survived", "hunting", "auditing", "accepted"] as const) {
    store.transition(accepted, to);
  }

  const cases: Array<[string, MutantStatus, MutantStatus]> = [
    [queued, "queued", "accepted"],
    [queued, "queued", "queued"],
    [killed, "killed", "hunting"],
    [accepted, "accepted", "rejected"],
    [accepted, "accepted", "accepted"],
  ];
  for (const [key, from, to] of cases) {
    const rowBefore = store.get(key);
    const historyBefore = store.history(key);
    assert.throws(
      () => store.transition(key, to, { reason: "nope", prUrl: "http://x" }),
      (err: unknown) =>
        err instanceof IllegalTransitionError && err.key === key && err.from === from && err.to === to,
    );
    assert.deepEqual(store.get(key), rowBefore);
    assert.deepEqual(store.history(key), historyBefore);
  }
  store.close();
});

test("unknown key throws and writes nothing", () => {
  const store = openStore(":memory:");
  assert.throws(() => store.transition("nope", "tested"), /unknown mutant: nope/);
  assert.throws(() => store.bumpAttempts("nope"), /unknown mutant: nope/);
  assert.deepEqual(store.history("nope"), []);
  assert.equal(store.nextUnfinished(), undefined);
  // The failed calls must have rolled back, so a new transaction can begin.
  assert.equal(store.enqueue(base).status, "queued");
  store.close();
});

test("patch fields are stored and kept across later transitions", () => {
  const store = openStore(":memory:");
  const { key } = store.enqueue(base);
  store.transition(key, "tested");
  store.transition(key, "survived");
  const hunting = store.transition(key, "hunting", { tirionSessionId: "sess-1" });
  assert.equal(hunting.tirionSessionId, "sess-1");
  const auditing = store.transition(key, "auditing");
  assert.equal(auditing.tirionSessionId, "sess-1");
  const rejected = store.transition(key, "rejected", { reason: "weak test", prUrl: "https://example.test/pr/1" });
  assert.equal(rejected.tirionSessionId, "sess-1");
  assert.equal(rejected.reason, "weak test");
  assert.equal(rejected.prUrl, "https://example.test/pr/1");
  store.close();
});

test("setPrUrl stores the URL, keeps the status and records no transition", () => {
  const store = openStore(":memory:");
  const { key } = store.enqueue(base);
  for (const to of ["tested", "survived", "hunting", "auditing"] as const) {
    store.transition(key, to);
  }
  const historyBefore = store.history(key);
  const updated = store.setPrUrl(key, "https://github.com/aryamanraj2/picomatch/pull/7");
  assert.equal(updated.prUrl, "https://github.com/aryamanraj2/picomatch/pull/7");
  assert.equal(updated.status, "auditing");
  assert.deepEqual(store.get(key), updated);
  assert.deepEqual(store.history(key), historyBefore);
  store.close();
});

test("setPrUrl throws for an unknown key and for a mutant that is not auditing", () => {
  const store = openStore(":memory:");
  assert.throws(() => store.setPrUrl("nope", "https://example.test/pr/1"), /unknown mutant: nope/);
  const { key } = store.enqueue(base);
  assert.throws(() => store.setPrUrl(key, "https://example.test/pr/1"), /not auditing/);
  assert.equal(store.get(key)?.prUrl, null);
  // The failed calls rolled back, so a new transaction can begin.
  assert.equal(store.transition(key, "tested").status, "tested");
  store.close();
});

test("bumpAttempts increments", () => {
  const store = openStore(":memory:");
  const { key } = store.enqueue(base);
  assert.equal(store.bumpAttempts(key), 1);
  assert.equal(store.bumpAttempts(key), 2);
  assert.equal(store.bumpAttempts(key), 3);
  assert.equal(store.get(key)?.attempts, 3);
  store.close();
});

test("nextUnfinished skips terminal rows in key order", () => {
  const store = openStore(":memory:");
  const [a, b, c] = [1, 2, 3].map((line) => store.enqueue(withLine(line)).key).sort((x, y) => x.localeCompare(y));
  assert.equal(store.nextUnfinished()?.key, a);
  store.transition(a, "tested");
  store.transition(a, "killed");
  assert.equal(store.nextUnfinished()?.key, b);
  store.transition(b, "tested");
  assert.equal(store.nextUnfinished()?.key, b);
  store.transition(b, "killed");
  assert.equal(store.nextUnfinished()?.key, c);
  store.transition(c, "tested");
  store.transition(c, "killed");
  assert.equal(store.nextUnfinished(), undefined);
  store.close();
});

test("nextUnfinished returns the smallest open key whatever the insert order", () => {
  const inputs = [1, 2, 3, 4, 5].map(withLine);
  const sorted = inputs.map(mutantKey).sort((x, y) => x.localeCompare(y));
  for (const order of [inputs, [...inputs].reverse()]) {
    const store = openStore(":memory:");
    for (const input of order) {
      store.enqueue(input);
    }
    for (const key of sorted) {
      assert.equal(store.nextUnfinished()?.key, key);
      store.transition(key, "tested");
      store.transition(key, "killed");
    }
    assert.equal(store.nextUnfinished(), undefined);
    store.close();
  }
});

test("an in-progress unit is returned again after reopening the database", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-next-"));
  try {
    const file = path.join(dir, "night.db");
    let store = openStore(file);
    for (const line of [1, 2, 3, 4, 5]) {
      const { key } = store.enqueue(withLine(line));
      store.transition(key, "tested");
      store.transition(key, "survived");
    }
    const picked = store.nextUnfinished()?.key as string;
    for (const status of ["hunting", "auditing"] as const) {
      store.transition(picked, status);
      store.close();
      store = openStore(file);
      assert.equal(store.nextUnfinished()?.key, picked);
      assert.equal(store.nextUnfinished()?.status, status);
    }
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("countByStatus has all 9 keys", () => {
  const store = openStore(":memory:");
  const empty = store.countByStatus();
  assert.deepEqual(Object.keys(empty).sort(), [...MUTANT_STATUSES].sort());
  assert.ok(Object.values(empty).every((n) => n === 0));
  const a = store.enqueue(withLine(1)).key;
  store.enqueue(withLine(2));
  store.transition(a, "tested");
  const counts = store.countByStatus();
  assert.equal(counts.queued, 1);
  assert.equal(counts.tested, 1);
  assert.equal(Object.keys(counts).length, 9);
  store.close();
});

test("state persists across close and reopen on a file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    const file = path.join(dir, "night.db");
    const first = openStore(file);
    const { key } = first.enqueue(base);
    first.transition(key, "tested");
    first.transition(key, "survived");
    first.close();

    const second = openStore(file);
    assert.equal(second.get(key)?.status, "survived");
    assert.deepEqual(
      second.history(key).map((h) => h.to),
      ["tested", "survived"],
    );
    assert.equal(second.nextUnfinished()?.key, key);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Takes the exclusive lock on a new database, writes, signals through a marker file, holds the lock for 500 ms, then commits.
const LOCK_HOLDER = `const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const [file, marker] = process.argv.slice(1);
const db = new DatabaseSync(file);
db.exec("BEGIN EXCLUSIVE");
db.exec("CREATE TABLE lock_probe (x INTEGER)");
db.exec("INSERT INTO lock_probe VALUES (1)");
fs.writeFileSync(marker, "locked\\n");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
db.exec("COMMIT");
db.close();
`;

async function waitForFile(file: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!fs.existsSync(file)) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${file}`);
    await sleep(10);
  }
}

test("openStore waits for a write lock held by another process instead of failing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-store-lock-"));
  try {
    const file = path.join(dir, "state.db");
    const marker = path.join(dir, "locked");
    // The child creates the file and holds its exclusive lock, as the crew does while it first opens the
    // store. openStore's first statement then meets a locked database and must wait, not fail.
    const child = spawn(process.execPath, ["-e", LOCK_HOLDER, file, marker], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", (code) => resolve(code));
    });
    await waitForFile(marker, 10_000);

    const startedAt = Date.now();
    const store = openStore(file);
    const waitedMs = Date.now() - startedAt;
    try {
      assert.equal(store.nextUnfinished(), undefined);
    } finally {
      store.close();
    }
    assert.equal(await exited, 0);
    assert.ok(waitedMs >= 200, `openStore returned after ${waitedMs} ms: it did not wait for the lock`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("all returns every row ordered by file, line, column, key", () => {
  const store = openStore(":memory:");
  assert.deepEqual(store.all(), []);
  const inputs: MutantInput[] = [
    { ...base, file: "lib/z.js", line: 1 },
    { ...base, line: 12, column: 2 },
    { ...base, line: 10, column: 9 },
    { ...base, line: 10, column: 4 },
    { ...base, line: 10, column: 4, replacement: "false" },
    { ...base, file: "lib/a.js", line: 99 },
  ];
  for (const input of inputs) {
    store.enqueue(input);
  }
  const rows = store.all();
  assert.equal(rows.length, inputs.length);
  const places = rows.map((m) => `${m.file}:${m.line}:${m.column}`);
  assert.deepEqual(places, [
    "lib/a.js:99:4",
    "lib/parse.js:10:4",
    "lib/parse.js:10:4",
    "lib/parse.js:10:9",
    "lib/parse.js:12:2",
    "lib/z.js:1:4",
  ]);
  const tied = rows.filter((m) => m.line === 10 && m.column === 4).map((m) => m.key);
  assert.deepEqual(tied, [...tied].sort((a, b) => (a < b ? -1 : 1)));
  store.close();
});
