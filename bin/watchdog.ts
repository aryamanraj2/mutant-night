import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openRunLog } from "../src/log/runlog.ts";

export interface WatchdogOptions {
  runsDir: string; // same dir the crew uses (NIGHT_RUNS_DIR)
  crewArgs: string[]; // passed to bin/night-shift.ts unchanged on every spawn
  env: NodeJS.ProcessEnv; // env for the crew; NIGHT_RUNS_DIR is forced to runsDir
  restartMs: number; // wait before each restart
  maxRestarts: number; // give up after this many restarts
  onSpawn?: (child: ChildProcess) => void; // test hook, called right after each spawn
}

interface CrewExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

type Decision = "done" | "bad_args" | "give_up" | "restart";

const USAGE = "usage: WATCHDOG_RESTART_MS and WATCHDOG_MAX_RESTARTS must be integers >= 0";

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
  type: string,
  message: string,
  data: Record<string, unknown> = {},
): void {
  const log = openRunLog(runsDir);
  try {
    log.append("watchdog", type, message, data);
  } finally {
    log.close();
  }
}

function runCrewOnce(opts: WatchdogOptions): Promise<CrewExit> {
  const crewPath = fileURLToPath(new URL("./night-shift.ts", import.meta.url));
  const child = spawn(process.execPath, [crewPath, ...opts.crewArgs], {
    env: { ...opts.env, NIGHT_RUNS_DIR: opts.runsDir },
    stdio: "inherit",
  });
  return new Promise((resolve) => {
    child.once("error", () => resolve({ code: 1, signal: null }));
    child.once("exit", (code, signal) => resolve({ code, signal }));
    opts.onSpawn?.(child);
  });
}

export async function runWatchdog(opts: WatchdogOptions): Promise<number> {
  const { runsDir, maxRestarts } = opts;
  logOnce(runsDir, "watchdog.started", `watchdog started: crew ${opts.crewArgs.join(" ")}`, {
    crewArgs: opts.crewArgs,
  });
  let restarts = 0;
  for (;;) {
    const exit = await runCrewOnce(opts);
    const decision = decide(exit, restarts, maxRestarts);
    if (decision === "done") {
      logOnce(runsDir, "watchdog.done", `crew finished after ${restarts} restarts`, { restarts });
      return 0;
    }
    if (decision === "bad_args") {
      logOnce(runsDir, "watchdog.bad_args", "crew rejected its arguments, not restarting");
      return 2;
    }
    if (decision === "give_up") {
      logOnce(runsDir, "watchdog.gave_up", `crew died ${restarts + 1} times, giving up`, {
        restarts,
      });
      return 1;
    }
    restarts++;
    const how = exit.signal ?? `exit ${exit.code}`;
    logOnce(runsDir, "crew.restarted", `crew died (${how}), restart ${restarts} of ${maxRestarts}`, {
      signal: exit.signal,
      code: exit.code,
      restarts,
    });
    await sleep(opts.restartMs);
  }
}

function parseCount(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const restartMs = parseCount(env.WATCHDOG_RESTART_MS ?? "2000");
  const maxRestarts = parseCount(env.WATCHDOG_MAX_RESTARTS ?? "100");
  if (restartMs === undefined || maxRestarts === undefined) {
    console.error(USAGE);
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  mkdirSync(runsDir, { recursive: true });
  return runWatchdog({ runsDir, crewArgs: argv, env, restartMs, maxRestarts });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
