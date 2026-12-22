import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import {
  CommandSubagentRunner,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  createShellSubagentProfile,
} from "@future-agi/omega-core";
import type { SubagentSessionRecord } from "@future-agi/omega-core";

const WORKER_PATH = path.resolve(import.meta.dirname, "..", "..", "bin", "tirion-worker.ts");
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const ORPHAN_POLL_MS = 50;
const ORPHAN_WAIT_MS = 5000;
const TIMEOUT_MESSAGE = "killed after the timeout";
const CANCELLED_MESSAGE = "cancelled";

export interface TirionRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface TirionRunner {
  run(input: { argv: string[]; cwd: string; timeoutMs: number }): Promise<TirionRun>;
  /** Kills a Tirion left running by a previous crew process (pidFile names a live process group). Returns its pid, or undefined. */
  killOrphan(): Promise<number | undefined>;
  dispose(): void;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid(pidFile: string): number | undefined {
  let text: string;
  try {
    text = fs.readFileSync(pidFile, "utf8").trim();
  } catch {
    return undefined;
  }
  const pid = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(pid) && pid > 1 ? pid : undefined;
}

async function waitUntilGone(pid: number): Promise<void> {
  const deadline = Date.now() + ORPHAN_WAIT_MS;
  while (isAlive(pid) && Date.now() < deadline) {
    await delay(ORPHAN_POLL_MS);
  }
}

async function killOrphanIn(pidFile: string): Promise<number | undefined> {
  const pid = readPid(pidFile);
  if (pid === undefined || !isAlive(pid)) {
    fs.rmSync(pidFile, { force: true });
    return undefined;
  }
  process.kill(-pid, "SIGKILL");
  await waitUntilGone(pid);
  fs.rmSync(pidFile, { force: true });
  return pid;
}

function toTirionRun(record: SubagentSessionRecord): TirionRun {
  const result = record.result;
  if (result === undefined) {
    return { exitCode: null, stdout: "", stderr: record.error ?? record.message ?? "no result from the subagent supervisor" };
  }
  if (result.timedOut) {
    return { exitCode: null, stdout: result.stdout, stderr: TIMEOUT_MESSAGE };
  }
  if (result.cancelled) {
    return { exitCode: null, stdout: result.stdout, stderr: CANCELLED_MESSAGE };
  }
  return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}

/** Stable per runs directory, so a restarted crew recognises (and sweeps) the sessions its dead predecessor left running. */
function supervisorIdFor(runsDir: string): string {
  const digest = createHash("sha256").update(path.resolve(runsDir)).digest("hex");
  return `mutant-night-tirion-${digest.slice(0, 12)}`;
}

export function createTirionRunner(opts: { runsDir: string; workerCommand?: string[] }): TirionRunner {
  // The worker runs in another directory, so the paths it is given must be absolute.
  const runsDir = path.resolve(opts.runsDir);
  fs.mkdirSync(runsDir, { recursive: true });
  const pidFile = path.join(runsDir, "tirion.pid");
  const [command, ...args] = opts.workerCommand ?? [process.execPath, WORKER_PATH];
  const profile = createShellSubagentProfile({ id: "tirion", name: "Tirion", command, args });
  const supervisor = new SubagentSupervisor({
    runner: new CommandSubagentRunner(),
    supervisorId: supervisorIdFor(runsDir),
    store: new FileSubagentSessionStore(path.join(runsDir, "subagents.json")),
  });
  // Sessions of a dead crew are marked failed once, before the first run or orphan check.
  const ready = supervisor.sweepStaleSessions().then(() => undefined);
  ready.catch(() => undefined);

  return {
    async run(input) {
      await ready;
      const sandbox = new LocalSandbox({
        mode: "local",
        root: input.cwd,
        confineShell: "off",
        inheritEnv: true,
        tempDirectory: "shared",
        maxOutputBytes: MAX_OUTPUT_BYTES,
      });
      try {
        const started = await supervisor.start({
          task: "Run Tirion on one surviving mutant",
          profile,
          sandbox,
          cwd: input.cwd,
          timeoutMs: input.timeoutMs,
          stdin: JSON.stringify({ argv: input.argv, pidFile }),
        });
        return toTirionRun(await supervisor.wait(started.id));
      } finally {
        await sandbox.dispose();
      }
    },
    async killOrphan() {
      await ready;
      return killOrphanIn(pidFile);
    },
    dispose() {
      supervisor.dispose();
    },
  };
}
