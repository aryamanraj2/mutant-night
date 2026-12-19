import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { main, runWatchdog } from "../bin/watchdog.ts";
import { verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A crew may be mid-append while we read, so only complete lines (ending in a newline) count.
function readEvents(dir: string): LogEvent[] {
  const file = path.join(dir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.pop();
  return lines.filter((l) => l.length > 0).map((l) => JSON.parse(l) as LogEvent);
}

function ofType(events: LogEvent[], type: string): LogEvent[] {
  return events.filter((e) => e.type === type);
}

function acceptedRows(dir: string): number {
  const store = openStore(path.join(dir, "state.db"));
  try {
    return store.countByStatus().accepted;
  } finally {
    store.close();
  }
}

function nextUnitIsAuditing(dir: string): boolean {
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

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
  });
}

interface Tracker {
  current: ChildProcess | undefined;
  spawned: number;
  aborted: boolean;
}

function onSpawnFor(tracker: Tracker): (child: ChildProcess) => void {
  return (child) => {
    tracker.current = child;
    tracker.spawned++;
    if (tracker.aborted) {
      child.kill("SIGKILL");
    }
  };
}

function midAudit(dir: string, minAccepted: number): boolean {
  const events = readEvents(dir);
  const accepted = ofType(events, "audit.accepted").length;
  const hunted = ofType(events, "hunt.done").length;
  return accepted >= minAccepted && hunted === accepted + 1 && nextUnitIsAuditing(dir);
}

// Waits until the next unit is mid-audit, SIGKILLs the live crew and returns how many
// units were accepted once the crew was really gone (nothing can be written after that).
async function killMidAudit(
  dir: string,
  tracker: Tracker,
  minAccepted: number,
  minSpawned: number,
): Promise<number> {
  const deadline = Date.now() + 60_000;
  while (tracker.spawned < minSpawned || !midAudit(dir, minAccepted)) {
    assert.ok(Date.now() < deadline, `no kill window with ${minAccepted}+ accepted within 60 s`);
    await sleep(25);
  }
  const child = tracker.current as ChildProcess;
  const exited = waitForExit(child);
  child.kill("SIGKILL");
  await exited;
  return ofType(readEvents(dir), "audit.accepted").length;
}

async function killTwice(dir: string, tracker: Tracker): Promise<number[]> {
  const first = await killMidAudit(dir, tracker, 5, 1);
  const second = await killMidAudit(dir, tracker, 12, 2);
  return [first, second];
}

function assertEachKeyOnce(events: LogEvent[]): void {
  const keys = ofType(events, "hunt.done").map((e) => e.data.key as string);
  assert.equal(new Set(keys).size, 20);
  for (const key of keys) {
    const mine = events.filter((e) => e.data.key === key);
    assert.equal(ofType(mine, "hunt.done").length, 1, `hunt.done for ${key}`);
    assert.equal(ofType(mine, "audit.accepted").length, 1, `audit.accepted for ${key}`);
  }
}

test("two SIGKILLs on a 20-unit run: every unit finishes exactly once", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    const tracker: Tracker = { current: undefined, spawned: 0, aborted: false };
    const watchdog = runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "20"],
      env: { ...process.env, FAKE_STEP_MS: "150" },
      restartMs: 200,
      maxRestarts: 5,
      onSpawn: onSpawnFor(tracker),
    });
    let kills: number[];
    try {
      kills = await killTwice(dir, tracker);
    } catch (err) {
      tracker.aborted = true;
      tracker.current?.kill("SIGKILL");
      await watchdog;
      throw err;
    }
    assert.equal(await watchdog, 0);

    assert.equal(acceptedRows(dir), 20);
    const events = readEvents(dir);
    assertEachKeyOnce(events);

    const restarted = ofType(events, "crew.restarted");
    assert.equal(restarted.length, 2);
    assert.ok(restarted.every((e) => e.data.signal === "SIGKILL"));
    const done = ofType(events, "watchdog.done");
    assert.equal(done.length, 1);
    assert.equal(done[0].message, "crew finished after 2 restarts");

    const resumed = ofType(events, "crew.resumed").map((e) => e.message);
    assert.deepEqual(
      resumed,
      kills.map((n) => `picked up again from mutant ${n + 1} of 20 (stage: auditing)`),
    );
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("bad crew args return 2 and are not retried", () =>
  withDir(async (dir) => {
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "x"],
      env: { ...process.env, FAKE_STEP_MS: "0" },
      restartMs: 0,
      maxRestarts: 3,
    });
    assert.equal(code, 2);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.bad_args").length, 1);
    assert.equal(ofType(events, "crew.restarted").length, 0);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("the watchdog gives up after maxRestarts", () =>
  withDir(async (dir) => {
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "1"],
      env: { ...process.env, FAKE_STEP_MS: "0" },
      restartMs: 0,
      maxRestarts: 1,
      onSpawn: (child) => {
        child.kill("SIGKILL");
      },
    });
    assert.equal(code, 1);
    const events = readEvents(dir);
    assert.equal(ofType(events, "crew.restarted").length, 1);
    const gaveUp = ofType(events, "watchdog.gave_up");
    assert.equal(gaveUp.length, 1);
    assert.equal(gaveUp[0].message, "crew died 2 times, giving up");
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("main runs the crew to completion", () =>
  withDir(async (dir) => {
    const code = await main(["--seed-fake", "2"], {
      ...process.env,
      NIGHT_RUNS_DIR: dir,
      FAKE_STEP_MS: "0",
    });
    assert.equal(code, 0);
    assert.equal(acceptedRows(dir), 2);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.started")[0].message, "watchdog started: crew --seed-fake 2");
    assert.equal(ofType(events, "watchdog.done")[0].message, "crew finished after 0 restarts");
  }));

test("main rejects bad watchdog settings with 2", () =>
  withDir(async (dir) => {
    const original = console.error;
    const printed: string[] = [];
    console.error = (...args: unknown[]) => {
      printed.push(args.join(" "));
    };
    try {
      const base = { ...process.env, NIGHT_RUNS_DIR: dir };
      assert.equal(await main([], { ...base, WATCHDOG_RESTART_MS: "-1" }), 2);
      assert.equal(await main([], { ...base, WATCHDOG_MAX_RESTARTS: "x" }), 2);
      assert.equal(await main([], { ...base, WATCHDOG_RESTART_MS: "1.5" }), 2);
    } finally {
      console.error = original;
    }
    assert.equal(printed.length, 3);
    assert.equal(
      printed[0],
      "usage: WATCHDOG_RESTART_MS and WATCHDOG_MAX_RESTARTS must be integers >= 0",
    );
  }));
