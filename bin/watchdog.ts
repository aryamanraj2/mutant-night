import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chaosConfigFromEnv, nextDelayMs, rng } from "../src/chaos/insomnia.ts";
import type { ChaosConfig } from "../src/chaos/insomnia.ts";
import { anchorBranch, startAnchoring } from "../src/log/anchor.ts";
import type { AnchorResult } from "../src/log/anchor.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { acquireLock } from "../src/store/lock.ts";
import type { RunLock } from "../src/store/lock.ts";

export interface AnchorSettings {
  repoDir: string; // the git checkout whose remote receives the runs/<date> branch
  remote: string;
  intervalMs: number;
}

export interface WatchdogOptions {
  runsDir: string; // same dir the crew uses (NIGHT_RUNS_DIR)
  crewArgs: string[]; // passed to bin/night-shift.ts unchanged on every spawn
  env: NodeJS.ProcessEnv; // env for the crew; NIGHT_RUNS_DIR is forced to runsDir
  restartMs: number; // wait before each restart
  maxRestarts: number; // give up after this many restarts
  onSpawn?: (child: ChildProcess) => void; // test hook, called right after each spawn
  chaos?: ChaosConfig; // Insomnia: SIGKILL the crew at random intervals
  deadlineMs?: number; // absolute epoch ms: stop the crew and end the night
  anchor?: AnchorSettings; // commit the run log's head hash to a runs/<date> branch and push it, on an interval
  lockWaitMs?: number; // how long to wait for an earlier watchdog or crew on runsDir to be gone
}

interface CrewExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

type Decision = "done" | "bad_args" | "give_up" | "restart";

const USAGE = "usage: WATCHDOG_RESTART_MS and WATCHDOG_MAX_RESTARTS must be integers >= 0";

// How long the crew gets to react to SIGTERM at the deadline before it is SIGKILLed.
const TERM_GRACE_MS = 30_000;
// setTimeout cannot wait longer than a signed 32-bit number of ms (about 24.8 days).
const MAX_NIGHT_HOURS = 600;
const MS_PER_HOUR = 3_600_000;
const MS_PER_MINUTE = 60_000;
const MAX_ANCHOR_MINUTES = 120;
const LOCK_WAIT_MS = 15_000;

function decide(exit: CrewExit, restarts: number, maxRestarts: number): Decision {
  if (exit.signal === null && exit.code === 0) {
    return "done";
  }
  if (exit.signal === null && exit.code === 2) {
    return "bad_args";
  }
  return restarts === maxRestarts ? "give_up" : "restart";
}

// The log is opened and closed around each write so the watchdog never holds
// the hash chain while a crew process may be writing to it.
function logOnce(
  runsDir: string,
  agent: string,
  type: string,
  message: string,
  data: Record<string, unknown> = {},
): void {
  const log = openRunLog(runsDir);
  try {
    log.append(agent, type, message, data);
  } finally {
    log.close();
  }
}

type Stop = "exited" | "chaos" | "deadline" | "signal";

// Signals that end the night: Ctrl-C, `kill <watchdog pid>` and a closed terminal.
const STOP_SIGNALS: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

interface CrewRun {
  exit: CrewExit;
  stop: Stop; // why the crew was stopped by the watchdog, "exited" when it ended on its own
  pid: number | undefined;
  afterMs: number; // how long the crew had been running
}

// Mutable state of one crew run. The timers live here so the exit handler can clear them.
interface Supervision {
  stop: Stop;
  chaosTimer: NodeJS.Timeout | undefined;
  otherTimers: NodeJS.Timeout[];
}

// The crew that is running right now, so a stop signal can reach it.
interface LiveCrew {
  pid: number;
  sup: Supervision;
}

interface Night {
  restarts: number;
  chaosKills: number;
  random: (() => number) | undefined;
  live: LiveCrew | undefined;
  stopSignal: NodeJS.Signals | undefined; // set by the first stop signal
  wake: (() => void) | undefined; // ends the pause before a restart early
}

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (err) {
    // The group is already gone: nothing left to kill.
    if (!(err instanceof Error && "code" in err && err.code === "ESRCH")) {
      throw err;
    }
  }
}

// Ends the night for this crew: disarm chaos, SIGTERM its group, SIGKILL after the grace period.
// Used by the deadline and by stop signals sent to the watchdog.
function terminateCrew(pid: number, sup: Supervision, why: "deadline" | "signal"): void {
  clearTimeout(sup.chaosTimer);
  if (sup.stop !== "exited") {
    return; // a chaos kill is already on its way; the loop ends the night afterwards
  }
  sup.stop = why;
  killGroup(pid, "SIGTERM");
  sup.otherTimers.push(setTimeout(() => killGroup(pid, "SIGKILL"), TERM_GRACE_MS));
}

function killForChaos(pid: number, sup: Supervision): void {
  if (sup.stop === "exited") {
    sup.stop = "chaos";
    killGroup(pid, "SIGKILL");
  }
}

function armTimers(
  opts: WatchdogOptions,
  pid: number,
  chaosDelayMs: number | undefined,
  sup: Supervision,
): void {
  if (chaosDelayMs !== undefined) {
    sup.chaosTimer = setTimeout(() => killForChaos(pid, sup), chaosDelayMs);
  }
  if (opts.deadlineMs !== undefined) {
    const wait = Math.max(0, opts.deadlineMs - Date.now());
    sup.otherTimers.push(setTimeout(() => terminateCrew(pid, sup, "deadline"), wait));
  }
}

function clearTimers(sup: Supervision): void {
  clearTimeout(sup.chaosTimer);
  for (const timer of sup.otherTimers) {
    clearTimeout(timer);
  }
}

function runCrewOnce(
  opts: WatchdogOptions,
  night: Night,
  chaosDelayMs: number | undefined,
): Promise<CrewRun> {
  const crewPath = fileURLToPath(new URL("./night-shift.ts", import.meta.url));
  // detached: the crew leads its own process group, so one kill takes its children too.
  // ipc: the channel closes when the watchdog dies, and the crew kills itself then.
  const child = spawn(process.execPath, [crewPath, ...opts.crewArgs], {
    env: { ...opts.env, NIGHT_RUNS_DIR: opts.runsDir },
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    detached: true,
  });
  const startedAt = Date.now();
  const sup: Supervision = { stop: "exited", chaosTimer: undefined, otherTimers: [] };
  if (child.pid !== undefined) {
    armTimers(opts, child.pid, chaosDelayMs, sup);
    night.live = { pid: child.pid, sup };
  }
  return new Promise((resolve) => {
    const finish = (exit: CrewExit): void => {
      clearTimers(sup);
      night.live = undefined;
      resolve({ exit, stop: sup.stop, pid: child.pid, afterMs: Date.now() - startedAt });
    };
    child.once("error", () => finish({ code: 1, signal: null }));
    child.once("exit", (code, signal) => finish({ code, signal }));
    opts.onSpawn?.(child);
  });
}

function countChaosKills(runsDir: string): number {
  const file = path.join(runsDir, "events.jsonl");
  if (!existsSync(file)) {
    return 0;
  }
  const lines = readFileSync(file, "utf8").split("\n");
  return lines.filter((l) => l.length > 0 && (JSON.parse(l) as LogEvent).type === "chaos.kill").length;
}

function pastDeadline(opts: WatchdogOptions): boolean {
  return opts.deadlineMs !== undefined && Date.now() >= opts.deadlineMs;
}

// The morning report at the end of the night: bin/report.ts runs once as a child, after the crew has
// stopped and the end event is logged, so the run log still has a single writer. Its exit code is
// ignored: the night's own code stands. REPORT_AT_END=0 turns it off.
function reportAtEnd(opts: WatchdogOptions): Promise<void> {
  if (opts.env.REPORT_AT_END === "0") {
    return Promise.resolve();
  }
  const reportPath = fileURLToPath(new URL("./report.ts", import.meta.url));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [reportPath, "--log", "--discord"], {
      env: { ...opts.env, NIGHT_RUNS_DIR: opts.runsDir },
      stdio: "inherit",
    });
    child.once("error", (err) => {
      console.error(`could not run the morning report: ${err.message}`);
      resolve();
    });
    child.once("exit", () => resolve());
  });
}

async function nightOver(opts: WatchdogOptions, night: Night): Promise<number> {
  logOnce(opts.runsDir, "watchdog", "watchdog.deadline", "night over: stopped the crew at the time limit", {
    chaosKills: night.chaosKills,
    restarts: night.restarts,
  });
  await reportAtEnd(opts);
  return 0;
}

function stopped(opts: WatchdogOptions, night: Night, signal: NodeJS.Signals): number {
  logOnce(opts.runsDir, "watchdog", "watchdog.stopped", `stopped by ${signal}: stopped the crew`, {
    signal,
    chaosKills: night.chaosKills,
    restarts: night.restarts,
  });
  return 128 + constants.signals[signal];
}

// The restart wait. A stop signal ends it at once.
function pause(night: Night, ms: number): Promise<void> {
  if (night.stopSignal !== undefined) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      night.wake = undefined;
      resolve();
    }, ms);
    night.wake = () => {
      clearTimeout(timer);
      night.wake = undefined;
      resolve();
    };
  });
}

// First signal: stop restarting and stop the crew. A later one SIGKILLs the crew at once.
function onStopSignal(night: Night, signal: NodeJS.Signals): void {
  if (night.stopSignal !== undefined) {
    if (night.live !== undefined) {
      killGroup(night.live.pid, "SIGKILL");
    }
    return;
  }
  night.stopSignal = signal;
  night.wake?.();
  if (night.live !== undefined) {
    terminateCrew(night.live.pid, night.live.sup, "signal");
  }
}

function nextChaosDelay(opts: WatchdogOptions, night: Night): number | undefined {
  if (opts.chaos === undefined || night.random === undefined) {
    return undefined;
  }
  return nextDelayMs(night.random, opts.chaos);
}

async function afterChaosKill(opts: WatchdogOptions, night: Night, run: CrewRun): Promise<void> {
  night.chaosKills++;
  logOnce(
    opts.runsDir,
    "chaos",
    "chaos.kill",
    `killed the crew (kill ${night.chaosKills} of the night)`,
    { kill: night.chaosKills, pid: run.pid, afterMs: run.afterMs },
  );
  await pause(night, opts.restartMs);
}

// Returns an exit code when the night is over, undefined to run the crew again.
async function afterCrewExit(
  opts: WatchdogOptions,
  night: Night,
  exit: CrewExit,
): Promise<number | undefined> {
  const { runsDir, maxRestarts } = opts;
  const decision = decide(exit, night.restarts, maxRestarts);
  if (decision === "done") {
    logOnce(runsDir, "watchdog", "watchdog.done", `crew finished after ${night.restarts} restarts`, {
      restarts: night.restarts,
      chaosKills: night.chaosKills,
    });
    await reportAtEnd(opts);
    return 0;
  }
  if (decision === "bad_args") {
    logOnce(runsDir, "watchdog", "watchdog.bad_args", "crew rejected its arguments, not restarting");
    return 2;
  }
  if (decision === "give_up") {
    logOnce(runsDir, "watchdog", "watchdog.gave_up", `crew died ${night.restarts + 1} times, giving up`, {
      restarts: night.restarts,
    });
    return 1;
  }
  night.restarts++;
  const how = exit.signal ?? `exit ${exit.code}`;
  logOnce(
    runsDir,
    "watchdog",
    "crew.restarted",
    `crew died (${how}), restart ${night.restarts} of ${maxRestarts}`,
    { signal: exit.signal, code: exit.code, restarts: night.restarts },
  );
  await pause(night, opts.restartMs);
  return undefined;
}

async function superviseOnce(opts: WatchdogOptions, night: Night): Promise<number | undefined> {
  const run = await runCrewOnce(opts, night, nextChaosDelay(opts, night));
  if (run.stop === "signal" && night.stopSignal !== undefined) {
    return stopped(opts, night, night.stopSignal);
  }
  if (run.stop === "chaos") {
    await afterChaosKill(opts, night, run);
    return undefined;
  }
  if (run.stop === "deadline") {
    return nightOver(opts, night);
  }
  return afterCrewExit(opts, night, run.exit);
}

function startedData(opts: WatchdogOptions): Record<string, unknown> {
  const deadline = opts.deadlineMs === undefined ? null : new Date(opts.deadlineMs).toISOString();
  return { crewArgs: opts.crewArgs, chaos: opts.chaos ?? null, deadline };
}

function printAnchor(result: AnchorResult): void {
  if (!result.ok) {
    console.log(`anchor: failed (${result.error})`);
  } else if (result.pushed) {
    console.log(`anchor: pushed ${result.count} events, head ${result.headHash.slice(0, 12)}`);
  } else {
    console.log(`anchor: unchanged (${result.count} events)`);
  }
}

function startAnchor(opts: WatchdogOptions): { stop: () => Promise<void> } | undefined {
  if (opts.anchor === undefined) {
    return undefined;
  }
  const { repoDir, remote, intervalMs } = opts.anchor;
  const anchorOpts = {
    repoDir,
    remote,
    branch: anchorBranch(opts.runsDir, new Date()),
    eventsFile: path.join(opts.runsDir, "events.jsonl"),
    env: opts.env,
  };
  return startAnchoring(anchorOpts, intervalMs, printAnchor);
}

// Makes this the only night on runsDir: holds watchdog.lock, and waits for crew.lock to be free so a
// crew that is still dying is gone. Undefined when either stays held.
function lockNight(runsDir: string, waitMs: number): RunLock | undefined {
  mkdirSync(runsDir, { recursive: true });
  const lock = acquireLock(path.join(runsDir, "watchdog.lock"), waitMs);
  if (lock === undefined) {
    return undefined;
  }
  const crew = acquireLock(path.join(runsDir, "crew.lock"), waitMs);
  if (crew === undefined) {
    lock.release();
    return undefined;
  }
  crew.release();
  return lock;
}

export async function runWatchdog(opts: WatchdogOptions): Promise<number> {
  const lock = lockNight(opts.runsDir, opts.lockWaitMs ?? LOCK_WAIT_MS);
  if (lock === undefined) {
    console.error(`another night is running in ${opts.runsDir}`);
    return 2;
  }
  try {
    return await runLockedNight(opts);
  } finally {
    lock.release();
  }
}

async function runLockedNight(opts: WatchdogOptions): Promise<number> {
  const night: Night = {
    restarts: 0,
    chaosKills: countChaosKills(opts.runsDir),
    random: opts.chaos === undefined ? undefined : rng(opts.chaos.seed),
    live: undefined,
    stopSignal: undefined,
    wake: undefined,
  };
  const handler = (signal: NodeJS.Signals): void => onStopSignal(night, signal);
  for (const signal of STOP_SIGNALS) {
    process.on(signal, handler);
  }
  let anchoring: { stop: () => Promise<void> } | undefined;
  try {
    logOnce(
      opts.runsDir,
      "watchdog",
      "watchdog.started",
      `watchdog started: crew ${opts.crewArgs.join(" ")}`,
      startedData(opts),
    );
    anchoring = startAnchor(opts);
    return await superviseNight(opts, night);
  } finally {
    // The last anchor runs after the report is written, and also after a stop signal.
    await anchoring?.stop();
    for (const signal of STOP_SIGNALS) {
      process.off(signal, handler);
    }
  }
}

async function superviseNight(opts: WatchdogOptions, night: Night): Promise<number> {
  for (;;) {
    if (night.stopSignal !== undefined) {
      return stopped(opts, night, night.stopSignal);
    }
    if (pastDeadline(opts)) {
      return await nightOver(opts, night);
    }
    const code = await superviseOnce(opts, night);
    if (code !== undefined) {
      return code;
    }
  }
}

function parseCount(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

function nightHoursFromEnv(env: NodeJS.ProcessEnv): { deadlineMs?: number } | { error: string } {
  const raw = env.NIGHT_HOURS;
  if (raw === undefined) {
    return {};
  }
  const hours = Number(raw);
  if (raw === "" || !Number.isFinite(hours) || hours <= 0 || hours > MAX_NIGHT_HOURS) {
    return { error: `NIGHT_HOURS must be a number of hours greater than 0 and at most ${MAX_NIGHT_HOURS} (got "${raw}")` };
  }
  return { deadlineMs: Date.now() + hours * MS_PER_HOUR };
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return value === undefined || value === "" ? fallback : value;
}

// ANCHOR_MINUTES unset or empty: anchoring is off.
function anchorFromEnv(env: NodeJS.ProcessEnv): { anchor?: AnchorSettings } | { error: string } {
  const raw = env.ANCHOR_MINUTES;
  if (raw === undefined || raw === "") {
    return {};
  }
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_ANCHOR_MINUTES) {
    return { error: `ANCHOR_MINUTES must be a number of minutes greater than 0 and at most ${MAX_ANCHOR_MINUTES} (got "${raw}")` };
  }
  return {
    anchor: {
      repoDir: nonEmpty(env.ANCHOR_REPO_DIR, path.resolve(import.meta.dirname, "..")),
      remote: nonEmpty(env.ANCHOR_REMOTE, "origin"),
      intervalMs: minutes * MS_PER_MINUTE,
    },
  };
}

interface NightSettings {
  chaos?: ChaosConfig;
  deadlineMs?: number;
  anchor?: AnchorSettings;
}

function nightSettingsFromEnv(env: NodeJS.ProcessEnv): { settings: NightSettings } | { errors: string[] } {
  const errors: string[] = [];
  const settings: NightSettings = {};
  if (env.CHAOS === "1") {
    const parsed = chaosConfigFromEnv(env);
    if ("errors" in parsed) {
      errors.push(...parsed.errors);
    } else {
      settings.chaos = parsed.config;
    }
  }
  const hours = nightHoursFromEnv(env);
  if ("error" in hours) {
    errors.push(hours.error);
  } else if (hours.deadlineMs !== undefined) {
    settings.deadlineMs = hours.deadlineMs;
  }
  const anchor = anchorFromEnv(env);
  if ("error" in anchor) {
    errors.push(anchor.error);
  } else if (anchor.anchor !== undefined) {
    settings.anchor = anchor.anchor;
  }
  return errors.length > 0 ? { errors } : { settings };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const restartMs = parseCount(env.WATCHDOG_RESTART_MS ?? "2000");
  const maxRestarts = parseCount(env.WATCHDOG_MAX_RESTARTS ?? "100");
  if (restartMs === undefined || maxRestarts === undefined) {
    console.error(USAGE);
    return 2;
  }
  const night = nightSettingsFromEnv(env);
  if ("errors" in night) {
    for (const error of night.errors) {
      console.error(error);
    }
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  mkdirSync(runsDir, { recursive: true });
  return runWatchdog({ runsDir, crewArgs: argv, env, restartMs, maxRestarts, ...night.settings });
}

// A closed terminal makes writes fail; the watchdog must live on to stop the crew and log it.
function ignoreClosedTerminal(stream: NodeJS.WriteStream): void {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EIO" && err.code !== "EPIPE") {
      throw err;
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  ignoreClosedTerminal(process.stdout);
  ignoreClosedTerminal(process.stderr);
  process.exitCode = await main(process.argv.slice(2), process.env);
}
