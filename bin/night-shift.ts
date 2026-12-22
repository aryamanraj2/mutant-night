import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fakeAgents, seedFakeMutants } from "../src/agents/fake.ts";
import type { FakeOptions } from "../src/agents/fake.ts";
import { realAgents, realConfigFromEnv } from "../src/agents/real.ts";
import type { RealConfig } from "../src/agents/real.ts";
import { runSaboteur } from "../src/agents/saboteur.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { RunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Store } from "../src/store/db.ts";
import { acquireLock } from "../src/store/lock.ts";
import { runCrew } from "../src/workflow/night.ts";
import type { UnitAgents } from "../src/workflow/night.ts";

const USAGE = "usage: night-shift [--seed-fake <n>] [--real] [--max-units <n>]";
const CREW_LOCK_WAIT_MS = 15_000;

interface Options {
  seed: number | undefined;
  real: boolean;
  maxUnits: number | undefined;
}

function positive(value: string | undefined): number | undefined | "bad" {
  if (value === undefined) {
    return undefined;
  }
  const n = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(n) && n >= 1 ? n : "bad";
}

function parseOptions(argv: string[]): Options | undefined {
  let values: { "seed-fake"?: string; real?: boolean; "max-units"?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        "seed-fake": { type: "string" },
        real: { type: "boolean" },
        "max-units": { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    return undefined;
  }
  const seed = positive(values["seed-fake"]);
  const maxUnits = positive(values["max-units"]);
  const real = values.real === true;
  if (seed === "bad" || maxUnits === "bad" || (real && seed !== undefined)) {
    return undefined;
  }
  return { seed, real, maxUnits };
}

function logSaboteurHandoff(log: RunLog, survived: number): void {
  log.append("saboteur", "handoff", `saboteur → hunter: ${survived} surviving mutants queued`, {
    from: "saboteur",
    to: "hunter",
    survived,
  });
}

async function crewRun(
  store: Store,
  log: RunLog,
  runsDir: string,
  agents: UnitAgents,
  maxUnits: number | undefined,
): Promise<number> {
  const { finished } = await runCrew({ store, log, runsDir, agents }, { maxUnits });
  const stoppedByLimit = store.nextUnfinished() !== undefined;
  const message = stoppedByLimit
    ? `stopped after ${finished} units (--max-units)`
    : `queue empty: ${finished} finished in this run`;
  log.append("system", "crew.done", message, { finished, stoppedByLimit });
  return 0;
}

async function runReal(
  store: Store,
  log: RunLog,
  runsDir: string,
  config: RealConfig,
  maxUnits: number | undefined,
): Promise<number> {
  const scan = await runSaboteur(store, log, {
    targetDir: config.targetDir,
    repo: config.repo,
    file: config.file,
    command: config.strykerCommand,
    runsDir,
  });
  if (scan.survived > 0) {
    logSaboteurHandoff(log, scan.survived);
  }
  return await crewRun(store, log, runsDir, realAgents(store, log, config), maxUnits);
}

async function runFake(
  store: Store,
  log: RunLog,
  runsDir: string,
  options: Options,
  fake: FakeOptions,
): Promise<number> {
  if (options.seed !== undefined) {
    seedFakeMutants(store, log, options.seed);
    logSaboteurHandoff(log, options.seed);
  }
  return await crewRun(store, log, runsDir, fakeAgents(store, log, fake), options.maxUnits);
}

// Opens the store and the log, runs the crew and closes both. The caller holds crew.lock.
async function runInDir(
  runsDir: string,
  options: Options,
  config: RealConfig | undefined,
  fake: FakeOptions,
): Promise<number> {
  const store = openStore(path.join(runsDir, "state.db"));
  const log = openRunLog(runsDir);
  try {
    if (config !== undefined) {
      return await runReal(store, log, runsDir, config, options.maxUnits);
    }
    return await runFake(store, log, runsDir, options, fake);
  } finally {
    log.close();
    store.close();
  }
}

export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv,
  lockWaitMs: number = CREW_LOCK_WAIT_MS,
): Promise<number> {
  const options = parseOptions(argv);
  if (options === undefined) {
    console.error(USAGE);
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  let config: RealConfig | undefined;
  if (options.real) {
    const parsed = realConfigFromEnv(env, runsDir);
    if (!parsed.ok) {
      for (const error of parsed.errors) {
        console.error(error);
      }
      return 2;
    }
    config = parsed.config;
  }
  const sendBackEvery = positive(env.FAKE_SEND_BACK_EVERY);
  if (sendBackEvery === "bad") {
    console.error("FAKE_SEND_BACK_EVERY must be a positive integer");
    return 2;
  }
  const coach = env.FAKE_COACH ?? "0";
  if (coach !== "0" && coach !== "1") {
    console.error("FAKE_COACH must be 1 or 0");
    return 2;
  }
  mkdirSync(runsDir, { recursive: true });
  // Taken before the log is opened: opening it can already write.
  const lock = acquireLock(path.join(runsDir, "crew.lock"), lockWaitMs);
  if (lock === undefined) {
    console.error(`another crew is running in ${runsDir}`);
    return 1; // not 2: the watchdog treats 2 as bad arguments and ends the night
  }
  try {
    const fake = { stepMs: Number(env.FAKE_STEP_MS ?? "0"), sendBackEvery, coach: coach === "1", runsDir };
    return await runInDir(runsDir, options, config, fake);
  } finally {
    lock.release();
  }
}

// The watchdog leads this crew over an IPC channel. When it dies, however it dies, so does the crew:
// resuming after a SIGKILL is what the run is built for, so nothing is cleaned up.
function killOwnGroup(): void {
  try {
    process.kill(-process.pid, "SIGKILL");
  } catch (err) {
    // This process does not lead a group: kill only itself.
    if (!(err instanceof Error && "code" in err && err.code === "ESRCH")) {
      throw err;
    }
    process.kill(process.pid, "SIGKILL");
  }
}

function dieWithParent(): void {
  if (process.send === undefined) {
    return; // started without an IPC channel
  }
  if (!process.connected) {
    killOwnGroup(); // the parent died while this process was still loading
    return;
  }
  process.on("disconnect", killOwnGroup);
  // After the listener, which refs the channel: a finished crew must still exit by itself.
  process.channel?.unref();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  dieWithParent();
  process.exitCode = await main(process.argv.slice(2), process.env);
}
