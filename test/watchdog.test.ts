import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SqliteMemoryStore } from "@future-agi/omega-core";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { main as crewMain } from "../bin/night-shift.ts";
import { main, runWatchdog } from "../bin/watchdog.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import { acquireLock } from "../src/store/lock.ts";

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
      env: { ...process.env, FAKE_STEP_MS: "150", REPORT_AT_END: "0" },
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
      env: { ...process.env, FAKE_STEP_MS: "0", REPORT_AT_END: "1" },
      restartMs: 0,
      maxRestarts: 3,
    });
    assert.equal(code, 2);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.bad_args").length, 1);
    assert.equal(ofType(events, "report.written").length, 0);
    assert.equal(ofType(events, "crew.restarted").length, 0);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("the watchdog gives up after maxRestarts", () =>
  withDir(async (dir) => {
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "1"],
      env: { ...process.env, FAKE_STEP_MS: "0", REPORT_AT_END: "1" },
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
    assert.equal(ofType(events, "report.written").length, 0);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("main runs the crew to completion", () =>
  withDir(async (dir) => {
    const code = await main(["--seed-fake", "2"], {
      ...process.env,
      NIGHT_RUNS_DIR: dir,
      FAKE_STEP_MS: "0",
      REPORT_AT_END: "0",
    });
    assert.equal(code, 0);
    assert.equal(acceptedRows(dir), 2);
    assert.equal(fs.existsSync(path.join(dir, "morning-report.html")), false);
    assert.equal(ofType(readEvents(dir), "report.written").length, 0);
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

// Importing Omega costs the crew about 1.2 s on every start, so kill intervals must be longer
// than that or no crew would ever get far enough to log anything.
const CHAOS_FAST = { minMs: 3500, maxMs: 4500, seed: 7 };

function chaosCrew(dir: string, extra: Partial<Parameters<typeof runWatchdog>[0]>) {
  return runWatchdog({
    runsDir: dir,
    crewArgs: ["--seed-fake", "20"],
    env: { ...process.env, FAKE_STEP_MS: "150", REPORT_AT_END: "0" },
    restartMs: 100,
    maxRestarts: 0, // chaos kills must not count against this
    ...extra,
  });
}

// After every chaos.kill the next crew run to get going logs crew.started or crew.resumed. A crew
// killed again while it is still booting logs nothing, so look at the rest of the log, not only
// at the gap before the next kill.
function assertResumedAfterEachKill(events: LogEvent[]): void {
  const kills = events.flatMap((e, i) => (e.type === "chaos.kill" ? [i] : []));
  kills.forEach((start, n) => {
    const after = events.slice(start + 1).map((e) => e.type);
    assert.ok(
      after.includes("crew.resumed") || after.includes("crew.started"),
      `no crew.started or crew.resumed after kill ${n + 1}`,
    );
  });
}

// A random SIGKILL can land after the fake Hunter logged hunt.done but before Omega journaled the
// tool result, so that one hunt re-runs on resume and logs again. That repeats a log line, never a
// unit: the Auditor still accepts each key once. Allow at most one extra hunt.done per kill.
function assertEachUnitFinishedOnce(events: LogEvent[], kills: number): void {
  const keys = new Set(ofType(events, "audit.accepted").map((e) => e.data.key as string));
  assert.equal(keys.size, 20);
  let repeats = 0;
  for (const key of keys) {
    const mine = events.filter((e) => e.data.key === key);
    assert.equal(ofType(mine, "audit.accepted").length, 1, `audit.accepted for ${key}`);
    const hunts = ofType(mine, "hunt.done").length;
    assert.ok(hunts >= 1, `hunt.done for ${key}`);
    repeats += hunts - 1;
  }
  assert.ok(repeats <= kills, `${repeats} repeated hunt.done lines for ${kills} kills`);
}

function seedChaosKills(dir: string, count: number): void {
  const log = openRunLog(dir);
  try {
    for (let kill = 1; kill <= count; kill++) {
      log.append("chaos", "chaos.kill", `killed the crew (kill ${kill} of the night)`, { kill });
    }
  } finally {
    log.close();
  }
}

function groupIsGone(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (err) {
    return err instanceof Error && "code" in err && err.code === "ESRCH";
  }
}

async function captureErrors(fn: () => Promise<void>): Promise<string[]> {
  const original = console.error;
  const printed: string[] = [];
  console.error = (...args: unknown[]) => {
    printed.push(args.join(" "));
  };
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return printed;
}

test("chaos on a 20-unit run: kills are numbered, logged and every unit finishes once", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    const code = await chaosCrew(dir, { chaos: CHAOS_FAST });
    assert.equal(code, 0);

    assert.equal(acceptedRows(dir), 20);
    const events = readEvents(dir);

    const kills = ofType(events, "chaos.kill");
    assert.ok(kills.length >= 2, `only ${kills.length} chaos kills`);
    assertEachUnitFinishedOnce(events, kills.length);
    kills.forEach((e, i) => {
      assert.equal(e.agent, "chaos");
      assert.equal(e.data.kill, i + 1);
      assert.equal(e.message, `killed the crew (kill ${i + 1} of the night)`);
      assert.equal(typeof e.data.pid, "number");
      assert.ok((e.data.afterMs as number) >= CHAOS_FAST.minMs - 100);
    });
    assert.equal(ofType(events, "crew.restarted").length, 0);
    assertResumedAfterEachKill(events);

    const done = ofType(events, "watchdog.done");
    assert.equal(done.length, 1);
    assert.equal(done[0].data.chaosKills, kills.length);
    assert.equal(done[0].data.restarts, 0);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

async function chaosWithSendBacks(dir: string, extra: NodeJS.ProcessEnv): Promise<LogEvent[]> {
  const code = await chaosCrew(dir, {
    chaos: CHAOS_FAST,
    env: { ...process.env, FAKE_STEP_MS: "150", REPORT_AT_END: "0", FAKE_SEND_BACK_EVERY: "3", ...extra },
  });
  assert.equal(code, 0);
  assert.equal(acceptedRows(dir), 20);
  const events = readEvents(dir);
  assert.ok(ofType(events, "chaos.kill").length >= 1);
  const accepted = ofType(events, "audit.accepted").map((e) => e.data.key);
  assert.equal(accepted.length, 20);
  assert.equal(new Set(accepted).size, 20);
  const sentBack = ofType(events, "audit.sent_back").map((e) => e.data.key);
  assert.ok(sentBack.length > 0);
  assert.equal(new Set(sentBack).size, sentBack.length);
  assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  return events;
}

test("chaos with send-backs: every unit is accepted once and the log verifies", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    await chaosWithSendBacks(dir, {});
  }));

test("chaos with send-backs and the Coach: every unit is accepted once and the log verifies", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    const events = await chaosWithSendBacks(dir, { FAKE_COACH: "1" });
    assert.ok(ofType(events, "coach.brief").length > 0);
    const memory = await SqliteMemoryStore.open(path.join(dir, "lessons.db"));
    try {
      const keys = (await memory.list("agent")).map((record) => record.metadata?.key);
      assert.ok(keys.length > 0);
      assert.equal(new Set(keys).size, keys.length, "one lesson per key");
    } finally {
      memory.close();
    }
  }));

test("the kill counter continues from a runs dir that already has chaos kills", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    seedChaosKills(dir, 2);
    const code = await chaosCrew(dir, { chaos: { minMs: 2500, maxMs: 2500, seed: 1 } });
    assert.equal(code, 0);
    const kills = ofType(readEvents(dir), "chaos.kill");
    assert.ok(kills.length >= 3);
    assert.deepEqual(
      kills.map((e) => e.data.kill),
      kills.map((_, i) => i + 1),
    );
    assert.equal(kills[2].message, "killed the crew (kill 3 of the night)");
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("the deadline stops a crew that cannot finish, disarms chaos and leaves no process", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const tracker: Tracker = { current: undefined, spawned: 0, aborted: false };
    const deadlineMs = Date.now() + 1500;
    const began = Date.now();
    const code = await chaosCrew(dir, {
      env: { ...process.env, FAKE_STEP_MS: "1000", REPORT_AT_END: "0" },
      chaos: { minMs: 20_000, maxMs: 20_000, seed: 1 },
      deadlineMs,
      onSpawn: onSpawnFor(tracker),
    });
    assert.equal(code, 0);
    assert.ok(Date.now() - began < 35_000);

    const events = readEvents(dir);
    const started = ofType(events, "watchdog.started")[0];
    assert.deepEqual(started.data.chaos, { minMs: 20_000, maxMs: 20_000, seed: 1 });
    assert.equal(started.data.deadline, new Date(deadlineMs).toISOString());
    const over = ofType(events, "watchdog.deadline");
    assert.equal(over.length, 1);
    assert.equal(over[0].message, "night over: stopped the crew at the time limit");
    assert.deepEqual(over[0].data, { chaosKills: 0, restarts: 0 });
    assert.equal(ofType(events, "chaos.kill").length, 0);
    assert.equal(ofType(events, "watchdog.done").length, 0);
    assert.equal(ofType(events, "crew.restarted").length, 0);
    assert.equal(tracker.spawned, 1);

    const child = tracker.current as ChildProcess;
    assert.equal(child.signalCode, "SIGTERM");
    assert.ok(groupIsGone(child.pid as number));
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("a deadline that has already passed ends the night without starting a crew", () =>
  withDir(async (dir) => {
    const tracker: Tracker = { current: undefined, spawned: 0, aborted: false };
    const code = await chaosCrew(dir, { deadlineMs: Date.now() - 1, onSpawn: onSpawnFor(tracker) });
    assert.equal(code, 0);
    assert.equal(tracker.spawned, 0);
    assert.equal(ofType(readEvents(dir), "watchdog.deadline").length, 1);
  }));

test("a crew that is killed by itself is restarted, and the deadline is checked before the restart", () =>
  withDir(async (dir) => {
    let spawned = 0;
    const code = await chaosCrew(dir, {
      maxRestarts: 1000,
      restartMs: 50,
      deadlineMs: Date.now() + 400,
      onSpawn: (child) => {
        spawned++;
        child.kill("SIGKILL");
      },
    });
    assert.equal(code, 0);
    const events = readEvents(dir);
    assert.ok(spawned >= 1);
    // The deadline can pass in the wait before a restart, or while the last crew is dying. The second logs no restart.
    const unlogged = spawned - ofType(events, "crew.restarted").length;
    assert.ok(unlogged === 0 || unlogged === 1, `${unlogged} deaths without a restart`);
    assert.equal(ofType(events, "watchdog.deadline").length, 1);
    assert.equal(ofType(events, "watchdog.gave_up").length, 0);
  }));

const WATCHDOG_PATH = fileURLToPath(new URL("../bin/watchdog.ts", import.meta.url));

interface ChildExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

function exitOf(child: ChildProcess): Promise<ChildExit> {
  return new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

async function waitForEvent(dir: string, type: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (ofType(readEvents(dir), type).length === 0) {
    assert.ok(Date.now() < deadline, `no ${type} event within 60 s`);
    await sleep(100);
  }
}

// The crew is the only child of the watchdog process.
function crewPidOf(watchdogPid: number): number | undefined {
  const found = spawnSync("pgrep", ["-P", String(watchdogPid)], { encoding: "utf8" });
  const first = found.stdout.split("\n")[0];
  return first === "" ? undefined : Number(first);
}

async function waitForCrewPid(watchdogPid: number): Promise<number> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const pid = crewPidOf(watchdogPid);
    if (pid !== undefined) {
      return pid;
    }
    assert.ok(Date.now() < deadline, "the watchdog has no crew child");
    await sleep(100);
  }
}

function killGroupIfAlive(pid: number): void {
  if (!groupIsGone(pid)) {
    process.kill(-pid, "SIGKILL");
  }
}

async function stopWatchdogWith(dir: string, signal: NodeJS.Signals, code: number): Promise<void> {
  const child = spawn(process.execPath, [WATCHDOG_PATH, "--seed-fake", "20"], {
    env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "2000", REPORT_AT_END: "1" },
    stdio: "inherit",
  });
  const exited = exitOf(child);
  let crewPid: number | undefined;
  try {
    await waitForEvent(dir, "crew.started");
    crewPid = await waitForCrewPid(child.pid as number);
    const sentAt = Date.now();
    child.kill(signal); // the watchdog only: the crew must be stopped by it, not by us
    const result = await exited;
    assert.ok(Date.now() - sentAt < 35_000);
    assert.deepEqual(result, { code, signal: null });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    if (crewPid !== undefined) {
      killGroupIfAlive(crewPid);
    }
  }
  const events = readEvents(dir);
  const stoppedEvents = ofType(events, "watchdog.stopped");
  assert.equal(stoppedEvents.length, 1);
  assert.equal(stoppedEvents[0].data.signal, signal);
  assert.equal(stoppedEvents[0].message, `stopped by ${signal}: stopped the crew`);
  assert.equal(ofType(events, "crew.restarted").length, 0);
  // Stopping the night is not finishing it: no morning report.
  assert.equal(ofType(events, "report.written").length, 0);
  assert.equal(fs.existsSync(path.join(dir, "morning-report.html")), false);
  assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  assert.ok(groupIsGone(crewPid as number), "the crew's process group is still alive");
}

test("SIGINT to the watchdog stops the crew and exits 130", { timeout: 90_000 }, () =>
  withDir((dir) => stopWatchdogWith(dir, "SIGINT", 130)));

test("SIGTERM to the watchdog stops the crew and exits 143", { timeout: 90_000 }, () =>
  withDir((dir) => stopWatchdogWith(dir, "SIGTERM", 143)));

async function waitFor(done: () => boolean, what: string, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(25);
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function spawnWatchdog(dir: string): ChildProcess {
  return spawn(process.execPath, [WATCHDOG_PATH, "--seed-fake", "6"], {
    env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "700", REPORT_AT_END: "0" },
    stdio: "ignore",
  });
}

// Kills a watchdog a test started, and its crew first: a broken crew would outlive its watchdog.
function cleanUp(child: ChildProcess | undefined): void {
  if (child === undefined || hasExited(child)) {
    return;
  }
  const crew = crewPidOf(child.pid as number);
  child.kill("SIGKILL");
  if (crew !== undefined) {
    killGroupIfAlive(crew);
  }
}

// Every unit is accepted once; only the one that was in flight at the signal may be hunted twice.
function assertNothingRepeated(events: LogEvent[]): void {
  const resumedAt = events.findIndex((e) => e.type === "crew.resumed");
  const before = events.slice(0, resumedAt);
  const finished = new Set(ofType(before, "audit.accepted").map((e) => e.data.key));
  const inFlight = ofType(before, "unit.started").find((e) => !finished.has(e.data.key))?.data.key;
  const keys = new Set(ofType(events, "audit.accepted").map((e) => e.data.key));
  assert.equal(keys.size, 6);
  for (const key of keys) {
    const mine = events.filter((e) => e.data.key === key);
    assert.equal(ofType(mine, "audit.accepted").length, 1, `audit.accepted for ${String(key)}`);
    const hunts = ofType(mine, "hunt.done").length;
    assert.ok(hunts === 1 || (hunts === 2 && key === inFlight), `${hunts} hunt.done for ${String(key)}`);
  }
}

// Signals a watchdog mid-job and starts another on the same runs dir at once.
async function signalAndRestart(dir: string, signal: NodeJS.Signals): Promise<ChildExit> {
  const first = spawnWatchdog(dir);
  const firstExit = exitOf(first);
  let second: ChildProcess | undefined;
  let oldCrew: number | undefined;
  try {
    await waitFor(() => ofType(readEvents(dir), "audit.accepted").length >= 2, "2 accepted units");
    oldCrew = await waitForCrewPid(first.pid as number);
    const oldPid = oldCrew;
    const sentAt = readEvents(dir).length;
    first.kill(signal);
    second = spawnWatchdog(dir);
    const secondExit = exitOf(second);
    await waitFor(() => ofType(readEvents(dir), "watchdog.started").length === 2, "the second night");
    await waitFor(() => groupIsGone(oldPid), "the first crew to be gone", 2000);
    await waitFor(() => hasExited(second as ChildProcess), "the second night to end");
    assert.deepEqual(await secondExit, { code: 0, signal: null });
    const events = readEvents(dir);
    assert.ok(ofType(events.slice(sentAt), "crew.resumed").length >= 1, "no crew.resumed after the signal");
    assertNothingRepeated(events);
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
    await waitFor(() => hasExited(first), "the first watchdog to exit");
    return await firstExit;
  } finally {
    cleanUp(first);
    cleanUp(second);
    if (oldCrew !== undefined) {
      killGroupIfAlive(oldCrew);
    }
  }
}

test("SIGHUP to the watchdog, then a restart at once: one crew, nothing repeated", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    assert.deepEqual(await signalAndRestart(dir, "SIGHUP"), { code: 129, signal: null });
    const stops = ofType(readEvents(dir), "watchdog.stopped");
    assert.equal(stops.length, 1);
    assert.equal(stops[0].data.signal, "SIGHUP");
  }));

test("SIGKILL of the watchdog, then a restart at once: one crew, nothing repeated", { timeout: 120_000 }, () =>
  withDir(async (dir) => {
    assert.deepEqual(await signalAndRestart(dir, "SIGKILL"), { code: null, signal: "SIGKILL" });
  }));

function quietOptions(dir: string): Parameters<typeof runWatchdog>[0] {
  return {
    runsDir: dir,
    crewArgs: ["--seed-fake", "1"],
    env: { ...process.env, FAKE_STEP_MS: "0", REPORT_AT_END: "0" },
    restartMs: 0,
    maxRestarts: 0,
    lockWaitMs: 200,
  };
}

test("a second watchdog beside a live one exits 2 and leaves the log as it was", { timeout: 90_000 }, () =>
  withDir(async (dir) => {
    const first = spawn(process.execPath, [WATCHDOG_PATH, "--seed-fake", "1"], {
      env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "60000", REPORT_AT_END: "0" },
      stdio: "ignore",
    });
    try {
      // The hunt now sleeps for a minute, so nothing else writes to the log.
      await waitFor(() => ofType(readEvents(dir), "unit.started").length === 1, "the unit to start");
      const file = path.join(dir, "events.jsonl");
      const before = fs.readFileSync(file);
      const printed = await captureErrors(async () => {
        assert.equal(await runWatchdog(quietOptions(dir)), 2);
      });
      assert.deepEqual(printed, [`another night is running in ${dir}`]);
      assert.deepEqual(fs.readFileSync(file), before);
      first.kill("SIGTERM");
      await waitFor(() => hasExited(first), "the first watchdog to exit");
    } finally {
      cleanUp(first);
    }
  }));

test("a watchdog exits 2 while a crew still holds crew.lock, and writes no log", () =>
  withDir(async (dir) => {
    const held = acquireLock(path.join(dir, "crew.lock"), 0);
    assert.ok(held);
    try {
      await captureErrors(async () => {
        assert.equal(await runWatchdog(quietOptions(dir)), 2);
      });
      assert.equal(fs.existsSync(path.join(dir, "events.jsonl")), false);
    } finally {
      held.release();
    }
    // The refused night kept no lock behind.
    assert.equal(await runWatchdog(quietOptions(dir)), 0);
  }));

test("a crew started while another holds crew.lock returns 1 and writes nothing", () =>
  withDir(async (dir) => {
    const file = path.join(dir, "events.jsonl");
    // An unfinished line, as a live writer leaves it mid-append: opening the log would rewrite it.
    fs.writeFileSync(file, "{\"half");
    const held = acquireLock(path.join(dir, "crew.lock"), 0);
    assert.ok(held);
    try {
      const printed = await captureErrors(async () => {
        const env = { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" };
        assert.equal(await crewMain(["--seed-fake", "1"], env, 100), 1);
      });
      assert.deepEqual(printed, [`another crew is running in ${dir}`]);
      assert.equal(fs.readFileSync(file, "utf8"), "{\"half");
      assert.equal(fs.existsSync(path.join(dir, "state.db")), false);
    } finally {
      held.release();
    }
  }));

const CREW_PATH = fileURLToPath(new URL("../bin/night-shift.ts", import.meta.url));

function spawnCrewWithChannel(dir: string, args: string[], stepMs: string): ChildProcess {
  return spawn(process.execPath, [CREW_PATH, ...args], {
    env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: stepMs },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
}

test("a crew with an IPC channel still exits by itself when the queue is empty", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const child = spawnCrewWithChannel(dir, [], "0");
    const exited = exitOf(child);
    try {
      await waitFor(() => hasExited(child), "the crew to exit", 30_000);
      assert.deepEqual(await exited, { code: 0, signal: null });
    } finally {
      child.kill("SIGKILL");
    }
  }));

test("a crew that leads no group kills only itself when the channel closes", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const child = spawnCrewWithChannel(dir, ["--seed-fake", "1"], "60000");
    const exited = exitOf(child);
    try {
      await waitFor(() => ofType(readEvents(dir), "unit.started").length === 1, "the unit to start");
      child.disconnect();
      await waitFor(() => hasExited(child), "the crew to die", 30_000);
      assert.deepEqual(await exited, { code: null, signal: "SIGKILL" });
    } finally {
      child.kill("SIGKILL");
    }
  }));

test("main turns chaos and the time limit on from the environment", () =>
  withDir(async (dir) => {
    const code = await main(["--seed-fake", "2"], {
      ...process.env,
      NIGHT_RUNS_DIR: dir,
      FAKE_STEP_MS: "0",
      REPORT_AT_END: "0",
      CHAOS: "1",
      CHAOS_MIN_MINUTES: "10",
      CHAOS_MAX_MINUTES: "20",
      CHAOS_SEED: "5",
      NIGHT_HOURS: "1",
    });
    assert.equal(code, 0);
    const events = readEvents(dir);
    const started = ofType(events, "watchdog.started")[0];
    assert.deepEqual(started.data.chaos, { minMs: 600_000, maxMs: 1_200_000, seed: 5 });
    assert.equal(typeof started.data.deadline, "string");
    assert.equal(ofType(events, "watchdog.done")[0].data.chaosKills, 0);
  }));

test("main leaves chaos and the deadline off by default", () =>
  withDir(async (dir) => {
    const env = {
      ...process.env,
      NIGHT_RUNS_DIR: dir,
      FAKE_STEP_MS: "0",
      REPORT_AT_END: "0",
      CHAOS: "0",
      NIGHT_HOURS: undefined,
    };
    assert.equal(await main(["--seed-fake", "1"], env), 0);
    const started = ofType(readEvents(dir), "watchdog.started")[0];
    assert.equal(started.data.chaos, null);
    assert.equal(started.data.deadline, null);
  }));

// The report runs for real here, with no model and no webhook, so it needs no key and reaches no network.
const REPORT_ON = { REPORT_AT_END: "1", OMEGA_MODEL: "", DISCORD_WEBHOOK_URL: "" };

test("a night that finishes ends with watchdog.done and then one report.written, and the log verifies", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "3"],
      env: { ...process.env, FAKE_STEP_MS: "0", ...REPORT_ON },
      restartMs: 0,
      maxRestarts: 1,
    });
    assert.equal(code, 0);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.done").length, 1);
    const written = ofType(events, "report.written");
    assert.equal(written.length, 1);
    assert.equal(events[events.length - 1], written[0]);
    assert.equal(events[events.length - 2].type, "watchdog.done");
    assert.equal(written[0].message, "morning report written (3 accepted, 0 need you)");
    assert.equal(written[0].data.discord, "off");
    assert.equal(written[0].data.summarySource, "fallback");
    assert.ok(fs.readFileSync(path.join(dir, "morning-report.html"), "utf8").includes("The run log checks out:"));
    assert.ok(fs.existsSync(path.join(dir, "night.json")));
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("the watchdog keeps its own exit code when the report fails", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "2"],
      // A spend cap that is not a positive number makes bin/report.ts exit 2.
      env: { ...process.env, FAKE_STEP_MS: "0", ...REPORT_ON, OMEGA_MAX_RUN_USD: "0" },
      restartMs: 0,
      maxRestarts: 1,
    });
    assert.equal(code, 0);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.done").length, 1);
    assert.equal(ofType(events, "report.written").length, 0);
    assert.equal(fs.existsSync(path.join(dir, "morning-report.html")), false);
  }));

test("a night that ends at its deadline also ends with the report", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const first = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "2"],
      env: { ...process.env, FAKE_STEP_MS: "0", ...REPORT_ON, REPORT_AT_END: "0" },
      restartMs: 0,
      maxRestarts: 1,
    });
    assert.equal(first, 0);
    const code = await runWatchdog({
      runsDir: dir,
      crewArgs: ["--seed-fake", "2"],
      env: { ...process.env, FAKE_STEP_MS: "0", ...REPORT_ON },
      restartMs: 0,
      maxRestarts: 1,
      deadlineMs: Date.now() - 1,
    });
    assert.equal(code, 0);
    const events = readEvents(dir);
    assert.equal(ofType(events, "watchdog.deadline").length, 1);
    assert.equal(events[events.length - 2].type, "watchdog.deadline");
    assert.equal(events[events.length - 1].type, "report.written");
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("main rejects bad chaos or time limit settings with 2", () =>
  withDir(async (dir) => {
    const base = { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" };
    const printed = await captureErrors(async () => {
      assert.equal(await main([], { ...base, CHAOS: "1", CHAOS_MIN_MINUTES: "x" }), 2);
      for (const hours of ["x", "0", "-1", "", "601"]) {
        assert.equal(await main([], { ...base, NIGHT_HOURS: hours }), 2);
      }
      assert.equal(await main([], { ...base, CHAOS: "1", CHAOS_SEED: "x", NIGHT_HOURS: "x" }), 2);
    });
    assert.match(printed[0], /^CHAOS_MIN_MINUTES /);
    assert.ok(printed.slice(1, 6).every((line) => line.startsWith("NIGHT_HOURS ")));
    assert.equal(printed.length, 8);
    assert.match(printed[6], /^CHAOS_SEED /);
    assert.equal(fs.existsSync(path.join(dir, "events.jsonl")), false);
  }));

// Anchoring runs against a bare repo in a temp dir, never the network and never this repo's own .git.
interface AnchorRig {
  bare: string;
  work: string;
  env: NodeJS.ProcessEnv;
}

function gitIn(cwd: string, env: NodeJS.ProcessEnv, args: string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

async function withAnchorRig(fn: (rig: AnchorRig) => Promise<void>): Promise<void> {
  await withDir(async (dir) => {
    const env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    };
    const bare = path.join(dir, "remote.git");
    const work = path.join(dir, "work");
    fs.mkdirSync(work);
    gitIn(dir, env, ["init", "--bare", "-b", "main", bare]);
    gitIn(work, env, ["init", "-b", "main"]);
    fs.writeFileSync(path.join(work, "README.md"), "hello\n");
    gitIn(work, env, ["add", "README.md"]);
    gitIn(work, env, ["-c", "commit.gpgsign=false", "commit", "-m", "first"]);
    gitIn(work, env, ["remote", "add", "origin", bare]);
    await fn({ bare, work, env });
  });
}

function anchoredHead(rig: AnchorRig): { count: number; headHash: string } {
  const branches = gitIn(rig.bare, rig.env, ["for-each-ref", "--format=%(refname:short)", "refs/heads/runs"]);
  assert.match(branches, /^runs\/\d{4}-\d\d-\d\d-mn-[A-Za-z0-9]+$/);
  return JSON.parse(gitIn(rig.bare, rig.env, ["show", `${branches}:head.json`]));
}

test("a night with anchoring ends with an anchor that includes report.written", { timeout: 60_000 }, () =>
  withAnchorRig(async (rig) => {
    await withDir(async (dir) => {
      const code = await runWatchdog({
        runsDir: dir,
        crewArgs: ["--seed-fake", "3"],
        env: { ...rig.env, FAKE_STEP_MS: "0", ...REPORT_ON },
        restartMs: 0,
        maxRestarts: 1,
        anchor: { repoDir: rig.work, remote: "origin", intervalMs: 3_600_000 },
      });
      assert.equal(code, 0);
      const events = readEvents(dir);
      assert.equal(events[events.length - 1].type, "report.written");
      const head = anchoredHead(rig);
      assert.equal(head.count, events.length);
      assert.equal(head.headHash, events[events.length - 1].hash);
      assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
    });
  }));

test("main reads ANCHOR_MINUTES, ANCHOR_REMOTE and ANCHOR_REPO_DIR from the environment", { timeout: 60_000 }, () =>
  withAnchorRig(async (rig) => {
    await withDir(async (dir) => {
      const code = await main(["--seed-fake", "2"], {
        ...rig.env,
        NIGHT_RUNS_DIR: dir,
        FAKE_STEP_MS: "0",
        REPORT_AT_END: "0",
        ANCHOR_MINUTES: "15",
        ANCHOR_REMOTE: "origin",
        ANCHOR_REPO_DIR: rig.work,
      });
      assert.equal(code, 0);
      assert.equal(anchoredHead(rig).count, readEvents(dir).length);
    });
  }));

test("main rejects a bad ANCHOR_MINUTES with 2", () =>
  withDir(async (dir) => {
    const base = { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" };
    const printed = await captureErrors(async () => {
      for (const minutes of ["x", "0", "500", "-1", "121"]) {
        assert.equal(await main([], { ...base, ANCHOR_MINUTES: minutes }), 2);
      }
    });
    assert.equal(printed.length, 5);
    assert.ok(printed.every((line) => line.startsWith("ANCHOR_MINUTES must be a number of minutes")));
    assert.equal(fs.existsSync(path.join(dir, "events.jsonl")), false);
  }));
