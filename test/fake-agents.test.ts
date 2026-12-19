import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { fakeAudit, fakeHunt, fakeMutantInput, seedFakeMutants } from "../src/agents/fake.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { LogEvent, RunLog } from "../src/log/runlog.ts";
import { mutantKey, openStore } from "../src/store/db.ts";
import type { Store } from "../src/store/db.ts";

const FAKE = { stepMs: 0 };

async function withEnv(fn: (store: Store, log: RunLog, dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-"));
  const store = openStore(path.join(dir, "state.db"));
  const log = openRunLog(dir);
  try {
    await fn(store, log, dir);
  } finally {
    log.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function events(dir: string, type: string): LogEvent[] {
  return fs
    .readFileSync(path.join(dir, "events.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as LogEvent)
    .filter((e) => e.type === type);
}

test("seedFakeMutants is idempotent and leaves rows survived", () =>
  withEnv((store, log, dir) => {
    seedFakeMutants(store, log, 3);
    seedFakeMutants(store, log, 3);
    const counts = store.countByStatus();
    assert.equal(counts.survived, 3);
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 3);
    for (let i = 1; i <= 3; i++) {
      const key = mutantKey(fakeMutantInput(i));
      assert.deepEqual(
        store.history(key).map((h) => `${h.from}->${h.to}`),
        ["queued->tested", "tested->survived"],
      );
    }
    assert.equal(events(dir, "scan.done").length, 2);
  }));

test("fakeHunt transitions first, is repeatable while hunting, and a no-op afterwards", () =>
  withEnv(async (store, log, dir) => {
    seedFakeMutants(store, log, 1);
    const key = mutantKey(fakeMutantInput(1));
    const first = await fakeHunt(store, log, key, FAKE);
    assert.deepEqual(first, { key, sessionId: "fake-" + key.slice(0, 8) });
    assert.equal(store.get(key)?.status, "hunting");
    assert.equal(events(dir, "hunt.done").length, 1);

    const again = await fakeHunt(store, log, key, FAKE);
    assert.deepEqual(again, first);
    assert.equal(store.history(key).filter((h) => h.to === "hunting").length, 1);
    assert.equal(events(dir, "hunt.done").length, 2);

    store.transition(key, "auditing");
    await fakeHunt(store, log, key, FAKE);
    assert.equal(events(dir, "hunt.done").length, 2);
  }));

test("fakeAudit accepts from hunting and is a no-op once accepted", () =>
  withEnv(async (store, log, dir) => {
    seedFakeMutants(store, log, 1);
    const key = mutantKey(fakeMutantInput(1));
    await fakeHunt(store, log, key, FAKE);
    const result = await fakeAudit(store, log, key, FAKE);
    assert.deepEqual(result, { key, verdict: "accepted" });
    assert.equal(store.get(key)?.status, "accepted");
    assert.deepEqual(
      store.history(key).map((h) => h.to),
      ["tested", "survived", "hunting", "auditing", "accepted"],
    );
    assert.equal(events(dir, "audit.accepted").length, 1);

    await fakeAudit(store, log, key, FAKE);
    assert.equal(store.history(key).length, 5);
    assert.equal(events(dir, "audit.accepted").length, 1);
  }));

test("fakeAudit retried from auditing finishes the unit", () =>
  withEnv(async (store, log, dir) => {
    seedFakeMutants(store, log, 1);
    const key = mutantKey(fakeMutantInput(1));
    await fakeHunt(store, log, key, FAKE);
    store.transition(key, "auditing");
    await fakeAudit(store, log, key, FAKE);
    assert.equal(store.get(key)?.status, "accepted");
    assert.equal(events(dir, "audit.accepted").length, 1);
  }));

test("status is written before the event is logged", () =>
  withEnv(async (store, log) => {
    seedFakeMutants(store, log, 1);
    const key = mutantKey(fakeMutantInput(1));
    const seen: string[] = [];
    const spy: RunLog = {
      append: (agent, type, message, data) => {
        seen.push(`${type}:${store.get(key)?.status}`);
        return log.append(agent, type, message, data);
      },
      headHash: () => log.headHash(),
      close: () => log.close(),
    };
    await fakeHunt(store, spy, key, FAKE);
    await fakeAudit(store, spy, key, FAKE);
    assert.deepEqual(seen, ["hunt.done:hunting", "audit.accepted:accepted"]);
  }));

test("unknown keys are rejected", () =>
  withEnv(async (store, log) => {
    await assert.rejects(fakeHunt(store, log, "nope", FAKE), /unknown mutant/);
    await assert.rejects(fakeAudit(store, log, "nope", FAKE), /unknown mutant/);
  }));
