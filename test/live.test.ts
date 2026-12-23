import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { main } from "../bin/feed.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { RunLog } from "../src/log/runlog.ts";
import { watchNight } from "../src/report/live.ts";
import type { Live } from "../src/report/live.ts";
import { acquireLock, isLocked } from "../src/store/lock.ts";

const START = Date.UTC(2026, 11, 22, 18, 30, 0);
const minute = (n: number): string => new Date(START + n * 60_000).toISOString();

interface Bench {
  dir: string;
  log: RunLog;
  crew: { alive: boolean };
  clock: { now: number };
  read: () => Live;
}

function withShift(fn: (bench: Bench) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-live-"));
  let tick = 0;
  const log = openRunLog(dir, { now: () => new Date(START + tick++ * 60_000) });
  const crew = { alive: true };
  const clock = { now: START };
  try {
    fn({ dir, log, crew, clock, read: watchNight(dir, { now: () => clock.now, crewAlive: () => crew.alive }) });
  } finally {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("no shift, no live state", () => {
  withShift(({ read, log }) => {
    assert.equal(read().phase, "idle");
    assert.equal(read().shift, null);
    log.append("system", "crew.started", "a crew without a watchdog");
    assert.equal(read().phase, "idle");
  });
});

test("working: the count, the total and the six newest lights, each mutant once", () => {
  withShift(({ read, log }) => {
    log.append("watchdog", "watchdog.started", "go", { crewArgs: ["--real"] });
    log.append("saboteur", "handoff", "505 queued", { survived: 505 });
    log.append("saboteur", "handoff", "after a restart", { survived: 400 });
    for (const key of ["a", "b", "c", "d", "d", "e", "f"]) {
      log.append("auditor", "audit.accepted", "yes", { key });
    }
    log.append("hunter", "hunt.stuck", "no", { key: "g" });
    const live = read();
    assert.equal(live.phase, "working");
    assert.equal(live.demo, false);
    assert.equal(live.shift, minute(0));
    assert.equal(live.total, 505);
    assert.equal(live.caught, 6);
    assert.equal(live.needsYou, 1);
    assert.deepEqual(live.latest, ["caught", "caught", "caught", "caught", "caught", "needs-you"]);
  });
});

test("a crew that has not shown up yet is on its way, not dead", () => {
  withShift(({ read, log, crew }) => {
    crew.alive = false;
    log.append("watchdog", "watchdog.started", "go", { crewArgs: ["--seed-fake", "20"] });
    read();
    assert.equal(read().phase, "working");
    assert.equal(read().demo, true);
  });
});

test("a dead crew shows as down at the second look, timed from the logged crash", () => {
  withShift(({ read, log, crew }) => {
    log.append("watchdog", "watchdog.started", "go");
    log.append("system", "crew.started", "hello");
    crew.alive = false;
    log.append("chaos", "chaos.kill", "bang"); // minute 2
    assert.equal(read().phase, "working");
    const live = read();
    assert.equal(live.phase, "down");
    assert.equal(live.downSince, minute(2));
    assert.equal(live.crashes, 1);
    crew.alive = true;
    assert.equal(read().phase, "working");
    assert.equal(read().downSince, null);
  });
});

test("a kill nobody logged is timed from when the crew was first missed", () => {
  withShift(({ read, log, crew, clock }) => {
    log.append("watchdog", "watchdog.started", "go");
    log.append("chaos", "chaos.kill", "an older one");
    log.append("system", "crew.resumed", "back");
    crew.alive = false;
    clock.now = START + 600_000;
    read();
    clock.now += 250;
    assert.equal(read().downSince, minute(10));
    clock.now += 13 * 3_600_000;
    assert.equal(read().phase, "idle");
  });
});

test("over: the night is offered only when its file was written after the end", () => {
  withShift(({ read, log, dir }) => {
    const file = path.join(dir, "night.json");
    fs.writeFileSync(file, "{}");
    log.append("watchdog", "watchdog.started", "go");
    log.append("watchdog", "watchdog.deadline", "over"); // minute 1
    fs.utimesSync(file, new Date(START), new Date(START));
    assert.deepEqual([read().phase, read().night], ["over", null]);
    fs.utimesSync(file, new Date(START + 120_000), new Date(START + 120_000));
    assert.equal(read().night, file);
    log.append("watchdog", "watchdog.started", "a new shift");
    assert.equal(read().phase, "working");
  });
});

test("a closed terminal looks like a dead crew, until nobody has started it again for a while", () => {
  withShift(({ read, log, crew, clock }) => {
    log.append("watchdog", "watchdog.started", "go");
    log.append("system", "crew.started", "here");
    log.append("watchdog", "watchdog.stopped", "stopped by SIGHUP"); // minute 2
    crew.alive = false;
    clock.now = START + 3 * 60_000;
    assert.deepEqual([read().phase, read().downSince], ["down", minute(2)]);
    clock.now = START + 17 * 60_000;
    assert.deepEqual([read().phase, read().night], ["over", null]);
    log.append("watchdog", "watchdog.started", "again");
    assert.equal(read().phase, "working");
  });
});

test("isLocked sees a holder in another process, and its death by SIGKILL", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-lock-"));
  const file = path.join(dir, "crew.lock");
  try {
    assert.equal(isLocked(file), false);
    const code = `import {acquireLock} from ${JSON.stringify(path.resolve(import.meta.dirname, "../src/store/lock.ts"))}; acquireLock(process.env.LOCK, 0); console.log("held"); setInterval(() => {}, 1000);`;
    const holder = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, LOCK: file }, stdio: ["ignore", "pipe", "ignore"] });
    await once(holder.stdout, "data");
    assert.equal(isLocked(file), true);
    holder.kill("SIGKILL");
    await once(holder, "exit");
    assert.equal(isLocked(file), false);
    // Looking does not take it away from anybody.
    const lock = acquireLock(file, 0);
    assert.ok(lock !== undefined);
    lock.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isLocked passes on anything that is not a held lock", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-lock-"));
  try {
    const file = path.join(dir, "crew.lock");
    fs.writeFileSync(file, "this is not a database, and it is long enough to be sure of that".repeat(20));
    assert.throws(() => isLocked(file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the feed prints a line at once, then one per change, until its reader has gone", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-feed-"));
  const log = openRunLog(dir);
  try {
    const lines: string[] = [];
    let leave = (): void => {};
    const gone = new Promise<void>((resolve) => {
      leave = resolve;
    });
    const done = main({ NIGHT_RUNS_DIR: dir }, { write: (line) => lines.push(line), gone });
    assert.equal(lines.length, 1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(lines.length, 1);
    log.append("watchdog", "watchdog.started", "go");
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[1]).phase, "working");
    leave();
    assert.equal(await done, 0);
  } finally {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("bin/feed.ts ends when stdin ends", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-feed-"));
  try {
    const out = execFileSync(process.execPath, [path.resolve(import.meta.dirname, "../bin/feed.ts")], {
      env: { ...process.env, NIGHT_RUNS_DIR: dir }, input: "", encoding: "utf8", timeout: 20_000, stdio: ["pipe", "pipe", "ignore"],
    });
    assert.equal(JSON.parse(out).phase, "idle");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
