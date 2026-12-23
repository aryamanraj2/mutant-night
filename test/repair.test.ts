import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { repairLog } from "../src/log/repair.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";
import type { LogEvent, RunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Store } from "../src/store/db.ts";

interface Env {
  dir: string;
  store: Store;
  log: RunLog;
}

function withEnv(fn: (env: Env) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-repair-"));
  const store = openStore(path.join(dir, "state.db"));
  const log = openRunLog(dir);
  try {
    fn({ dir, store, log });
  } finally {
    log.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function events(dir: string): LogEvent[] {
  const file = path.join(dir, "events.jsonl");
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0) : [];
  return lines.map((l) => JSON.parse(l) as LogEvent);
}

function hunting(store: Store, line: number): string {
  const { key } = store.enqueue({ repo: "r", commit: "c", file: "a.js", line, column: 1, mutatorName: "M", replacement: "x" });
  store.transition(key, "tested");
  store.transition(key, "survived");
  store.transition(key, "hunting");
  return key;
}

function auditing(store: Store, line: number): string {
  const key = hunting(store, line);
  store.transition(key, "auditing");
  return key;
}

/** Repairs once and checks the one restored event, then that a second run adds nothing. */
function assertRestores(env: Env, expected: Pick<LogEvent, "agent" | "type" | "message" | "data">): void {
  assert.equal(repairLog(env.store, env.log, env.dir), 1);
  const [event, ...rest] = events(env.dir);
  assert.equal(rest.length, 0);
  assert.deepEqual({ agent: event.agent, type: event.type, message: event.message, data: event.data }, expected);
  assert.equal(repairLog(env.store, env.log, env.dir), 0);
  assert.equal(events(env.dir).length, 1);
  assert.equal(verifyFile(path.join(env.dir, "events.jsonl")).ok, true);
}

test("repairLog restores a lost audit.accepted with its PR URL", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.transition(key, "accepted", { prUrl: "https://example.test/pr/1" });
    assertRestores(env, {
      agent: "auditor",
      type: "audit.accepted",
      message: `mutant ${key.slice(0, 8)}: accepted (log line restored after a crash)`,
      data: { key, prUrl: "https://example.test/pr/1", restored: true },
    });
  }));

test("repairLog leaves prUrl out when there is none", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.transition(key, "accepted");
    repairLog(env.store, env.log, env.dir);
    assert.deepEqual(events(env.dir)[0].data, { key, restored: true });
  }));

test("repairLog restores a lost audit.rejected", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.transition(key, "rejected", { reason: "gate 4: survived" });
    assertRestores(env, {
      agent: "auditor",
      type: "audit.rejected",
      message: `mutant ${key.slice(0, 8)}: rejected (gate 4: survived) (log line restored after a crash)`,
      data: { key, gate: 4, reason: "gate 4: survived", restored: true },
    });
  }));

test("repairLog restores a lost hunt.stuck", () =>
  withEnv((env) => {
    const key = hunting(env.store, 1);
    env.store.transition(key, "stuck", { reason: "gave up" });
    assertRestores(env, {
      agent: "hunter",
      type: "hunt.stuck",
      message: `mutant ${key.slice(0, 8)}: stuck: gave up (log line restored after a crash)`,
      data: { key, reason: "gave up", restored: true },
    });
  }));

test("repairLog restores a lost audit.sent_back", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.sendBack(key, "gate 3: failed");
    assertRestores(env, {
      agent: "auditor",
      type: "audit.sent_back",
      message: `mutant ${key.slice(0, 8)}: sent back (gate 3: failed) (log line restored after a crash)`,
      data: { key, gate: 3, reason: "gate 3: failed", sendBack: 1, restored: true },
    });
  }));

test("repairLog restores only the second of two send-backs, with its own reason", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.sendBack(key, "first");
    env.log.append("auditor", "audit.sent_back", "sent back", { key, reason: "first", sendBack: 1 });
    env.store.transition(key, "auditing");
    env.store.sendBack(key, "second");

    assert.equal(repairLog(env.store, env.log, env.dir), 1);

    const sent = events(env.dir).filter((e) => e.type === "audit.sent_back");
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].data, { key, gate: 0, reason: "second", sendBack: 2, restored: true });
    assert.equal(repairLog(env.store, env.log, env.dir), 0);
    assert.equal(verifyFile(path.join(env.dir, "events.jsonl")).ok, true);
  }));

test("repairLog appends nothing to a complete log or for unfinished mutants", () =>
  withEnv((env) => {
    const accepted = auditing(env.store, 1);
    env.store.transition(accepted, "accepted");
    env.log.append("auditor", "audit.accepted", "accepted", { key: accepted });
    const rejected = auditing(env.store, 2);
    env.store.transition(rejected, "rejected", { reason: "weak" });
    env.log.append("auditor", "audit.rejected", "rejected", { key: rejected });
    const stuck = hunting(env.store, 3);
    env.store.transition(stuck, "stuck", { reason: "gave up" });
    env.log.append("hunter", "hunt.stuck", "stuck", { key: stuck });
    hunting(env.store, 4);
    auditing(env.store, 5);
    const before = fs.readFileSync(path.join(env.dir, "events.jsonl"), "utf8");

    assert.equal(repairLog(env.store, env.log, env.dir), 0);
    assert.equal(fs.readFileSync(path.join(env.dir, "events.jsonl"), "utf8"), before);
  }));

test("repairLog treats a missing events file as empty and does not write to the store", () =>
  withEnv((env) => {
    const key = auditing(env.store, 1);
    env.store.transition(key, "accepted");
    const row = env.store.get(key);
    const history = env.store.history(key);
    assert.equal(fs.existsSync(path.join(env.dir, "events.jsonl")), false);

    assert.equal(repairLog(env.store, env.log, env.dir), 1);

    assert.deepEqual(env.store.get(key), row);
    assert.deepEqual(env.store.history(key), history);
  }));
