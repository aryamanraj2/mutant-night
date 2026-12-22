import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { main } from "../bin/night-shift.ts";
import { fakeAgents, fakeMutantInput, seedFakeMutants } from "../src/agents/fake.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import { assertToolOwner, checkpointPath, checkpointSaver, handoffFor, runCrew } from "../src/workflow/night.ts";

async function withDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readEvents(dir: string): LogEvent[] {
  const file = path.join(dir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as LogEvent);
}

function assertEachKeyOnce(events: LogEvent[], keys: string[]): void {
  for (const key of keys) {
    const mine = events.filter((e) => e.data.key === key);
    assert.equal(mine.filter((e) => e.type === "hunt.done").length, 1, `hunt.done for ${key}`);
    assert.equal(mine.filter((e) => e.type === "audit.accepted").length, 1, `audit.accepted for ${key}`);
  }
}

function acceptedCount(dir: string): number {
  const store = openStore(path.join(dir, "state.db"));
  try {
    return store.countByStatus().accepted;
  } finally {
    store.close();
  }
}

test("checkpointSaver writes atomically and ignores other events", () =>
  withDir((dir) => {
    const save = checkpointSaver(dir, "k1");
    save({ kind: "workflow.step.started" });
    assert.equal(fs.existsSync(checkpointPath(dir, "k1")), false);
    save({ kind: "workflow.checkpointed", workflowRunId: "r1", checkpoint: { id: "c1" } });
    const saved = JSON.parse(fs.readFileSync(checkpointPath(dir, "k1"), "utf8")) as {
      workflowRunId: string;
      checkpoint: { id: string };
    };
    assert.deepEqual(saved, { workflowRunId: "r1", checkpoint: { id: "c1" } });
    assert.deepEqual(fs.readdirSync(path.join(dir, "checkpoints")), ["k1.json"]);
    save({ kind: "workflow.checkpointed", workflowRunId: "r1", checkpoint: { id: "c2" } });
    assert.equal((JSON.parse(fs.readFileSync(checkpointPath(dir, "k1"), "utf8")) as { checkpoint: { id: string } }).checkpoint.id, "c2");
  }));

test("runCrew finishes every unit once without journal warnings", () =>
  withDir(async (dir) => {
    const warnings: string[] = [];
    const onWarning = (w: Error & { code?: string }) => {
      warnings.push(w.code ?? w.name);
    };
    process.on("warning", onWarning);
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    try {
      seedFakeMutants(store, log, 3);
      const result = await runCrew({ store, log, runsDir: dir, agents: fakeAgents(store, log, { stepMs: 0 }) });
      assert.equal(result.finished, 3);
      assert.equal(store.countByStatus().accepted, 3);
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("warning", onWarning);
      log.close();
      store.close();
    }
    assert.ok(!warnings.includes("OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT"));
    const events = readEvents(dir);
    assert.equal(events.filter((e) => e.type === "crew.started").length, 1);
    assert.equal(events.filter((e) => e.type === "unit.started").length, 3);
    assertEachKeyOnce(events, events.filter((e) => e.type === "hunt.done").map((e) => e.data.key as string));
    assert.equal(events.filter((e) => e.type === "hunt.done").length, 3);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("a fake crew logs the roles once, then per unit hunt, handoff, audit, handoff", () =>
  withDir(async (dir) => {
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    try {
      seedFakeMutants(store, log, 3);
      await runCrew({ store, log, runsDir: dir, agents: fakeAgents(store, log, { stepMs: 0 }) });
    } finally {
      log.close();
      store.close();
    }
    const events = readEvents(dir);
    const roles = events.filter((e) => e.type === "crew.roles");
    assert.equal(roles.length, 1);
    assert.equal(
      roles[0].message,
      "roles: saboteur (sabotage) → hunter (hunt) → auditor (audit) → reporter (report)",
    );
    assert.deepEqual(roles[0].data, {
      roles: [
        { id: "saboteur", tools: ["sabotage"] },
        { id: "hunter", tools: ["hunt"] },
        { id: "auditor", tools: ["audit"] },
        { id: "reporter", tools: ["report"] },
      ],
    });
    const started = events.findIndex((e) => e.type === "crew.started");
    assert.equal(events[started + 1].type, "crew.roles");
    const keys = events.filter((e) => e.type === "hunt.done").map((e) => e.data.key as string);
    assert.equal(keys.length, 3);
    for (const key of keys) {
      const mine = events.filter((e) => e.data.key === key).map((e) => `${e.type}:${e.data.to ?? ""}`);
      assert.deepEqual(
        mine.filter((t) => t !== "unit.started:"),
        ["hunt.done:", "handoff:auditor", "audit.accepted:", "handoff:reporter"],
      );
    }
    const handoffs = events.filter((e) => e.type === "handoff");
    assert.equal(handoffs.length, 6);
    assert.equal(handoffs.filter((e) => e.data.from === "hunter" && e.data.to === "auditor").length, 3);
    assert.equal(handoffs.filter((e) => e.data.from === "auditor" && e.data.to === "reporter").length, 3);
    assert.ok(handoffs.every((e) => e.agent === e.data.from));
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("handoffFor maps the real and fake agents' results and ignores unknown shapes", () => {
  const key = "0123456789abcdef";
  assert.deepEqual(handoffFor("hunt", key, { kind: "auditing", sessionId: "s1" }), {
    from: "hunter",
    to: "auditor",
    message: "hunter → auditor: mutant 01234567: test ready for the gates",
    data: { from: "hunter", to: "auditor", key },
  });
  assert.equal(handoffFor("hunt", key, { key, sessionId: "fake-01234567" })?.to, "auditor");
  assert.deepEqual(handoffFor("hunt", key, { kind: "stuck", reason: "no test" }), {
    from: "hunter",
    to: "reporter",
    message: "hunter → reporter: mutant 01234567: stuck, needs you",
    data: { from: "hunter", to: "reporter", key },
  });
  assert.deepEqual(handoffFor("audit", key, { verdict: "accepted", prUrl: "https://example.test/pr/1" }), {
    from: "auditor",
    to: "reporter",
    message: "auditor → reporter: mutant 01234567: accepted",
    data: { from: "auditor", to: "reporter", key, verdict: "accepted" },
  });
  assert.equal(handoffFor("audit", key, { verdict: "rejected", reason: "gate 2" })?.message, "auditor → reporter: mutant 01234567: rejected");
  assert.equal(handoffFor("audit", key, { verdict: "skipped", status: "accepted" }), undefined);
  assert.equal(handoffFor("hunt", key, { kind: "weird" }), undefined);
  assert.equal(handoffFor("hunt", key, null), undefined);
  assert.equal(handoffFor("hunt", key, "text"), undefined);
  assert.equal(handoffFor("report", key, { verdict: "accepted" }), undefined);
});

test("assertToolOwner checks the tool against its role", () => {
  assertToolOwner("hunt", "hunter");
  assertToolOwner("audit", "auditor");
  assert.throws(() => assertToolOwner("hunt", "auditor"), /tool hunt does not belong to role auditor/);
  assert.throws(() => assertToolOwner("nope", "hunter"), /no role owns the tool: nope/);
});

test("runCrew stops after maxUnits and leaves the rest unfinished", () =>
  withDir(async (dir) => {
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    try {
      seedFakeMutants(store, log, 5);
      const deps = { store, log, runsDir: dir, agents: fakeAgents(store, log, { stepMs: 0 }) };
      const result = await runCrew(deps, { maxUnits: 2 });
      assert.equal(result.finished, 2);
      const counts = store.countByStatus();
      assert.equal(counts.accepted, 2);
      assert.equal(counts.survived, 3);
      assert.equal((await runCrew(deps)).finished, 3);
      assert.equal(store.countByStatus().accepted, 5);
    } finally {
      log.close();
      store.close();
    }
  }));

test("runCrew on a store where every unit is finished logs one crew.resumed and runs nothing", () =>
  withDir(async (dir) => {
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    try {
      seedFakeMutants(store, log, 3);
      const keys = [1, 2, 3].map((i) => store.enqueue(fakeMutantInput(i)).key);
      for (const key of keys) {
        store.transition(key, "hunting");
      }
      store.transition(keys[0], "auditing");
      store.transition(keys[0], "accepted");
      store.transition(keys[1], "auditing");
      store.transition(keys[1], "rejected");
      store.transition(keys[2], "stuck");
      const killed = store.enqueue(fakeMutantInput(4)).key;
      store.transition(killed, "tested");
      store.transition(killed, "killed");

      const result = await runCrew({ store, log, runsDir: dir, agents: fakeAgents(store, log, { stepMs: 0 }) });
      assert.deepEqual(result, { finished: 0 });
    } finally {
      log.close();
      store.close();
    }
    const events = readEvents(dir);
    const resumed = events.filter((e) => e.type === "crew.resumed");
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0].message, "picked up again: all 3 mutants already finished");
    assert.deepEqual(resumed[0].data, { done: 3, total: 3, key: null, stage: "finished" });
    for (const type of ["crew.started", "crew.roles", "unit.started"]) {
      assert.equal(events.filter((e) => e.type === type).length, 0, type);
    }
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

function waitForExit(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
  });
}

function firstUnitIsAuditing(dir: string): boolean {
  if (!fs.existsSync(path.join(dir, "state.db"))) {
    return false;
  }
  const store = openStore(path.join(dir, "state.db"));
  try {
    return store.nextUnfinished()?.status === "auditing";
  } finally {
    store.close();
  }
}

// The first hunt is logged, then the audit step starts and moves the row to auditing before it sleeps.
async function waitForFirstHunt(dir: string, deadline: number): Promise<void> {
  while (!(readEvents(dir).some((e) => e.type === "hunt.done") && firstUnitIsAuditing(dir))) {
    assert.ok(Date.now() < deadline, "timed out waiting for the first audit to start");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("a SIGKILL mid-run resumes without repeating finished work", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const child = spawn(process.execPath, ["bin/night-shift.ts", "--seed-fake", "3"], {
      env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "1500" },
      stdio: "ignore",
    });
    const exited = waitForExit(child);
    await waitForFirstHunt(dir, Date.now() + 30_000);
    child.kill("SIGKILL");
    await exited;

    const code = await main([], { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" });
    assert.equal(code, 0);

    assert.equal(acceptedCount(dir), 3);
    const events = readEvents(dir);
    const keys = events.filter((e) => e.type === "hunt.done").map((e) => e.data.key as string);
    assert.equal(new Set(keys).size, 3);
    assertEachKeyOnce(events, keys);
    const resumed = events.find((e) => e.type === "crew.resumed");
    assert.ok(resumed, "crew.resumed event");
    assert.equal(resumed.message, "picked up again from mutant 1 of 3 (stage: auditing)");
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));
