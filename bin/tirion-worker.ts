import { spawn } from "node:child_process";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { childEnv } from "../src/agents/child-env.ts";

// The command Omega's subagent profile runs. It reads { argv, pidFile } as JSON from stdin, starts argv in its own
// process group, records the child's pid in pidFile, forwards SIGTERM/SIGINT to that group, and exits like the child.

const BAD_INPUT_EXIT = 2;
const SPAWN_FAILED_EXIT = 127;
const SIGNAL_EXIT_BASE = 128;

interface WorkerTask {
  argv: string[];
  pidFile: string;
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk: Buffer) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

function parseTask(text: string): WorkerTask | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "tirion-worker: stdin is not JSON";
  }
  const task = value as Partial<WorkerTask> | null;
  const argvOk = Array.isArray(task?.argv) && task.argv.length > 0 && task.argv.every((a) => typeof a === "string");
  if (!argvOk || typeof task?.pidFile !== "string" || task.pidFile === "") {
    return "tirion-worker: stdin needs a non-empty argv array of strings and a pidFile";
  }
  return { argv: task.argv as string[], pidFile: task.pidFile };
}

function writePidFile(pidFile: string, pid: number): void {
  const tmp = `${pidFile}.${process.pid}.tmp`;
  writeFileSync(tmp, String(pid));
  renameSync(tmp, pidFile);
}

function exitCodeFor(code: number | null, signal: NodeJS.Signals | null): number {
  if (signal !== null) {
    return SIGNAL_EXIT_BASE + (os.constants.signals[signal] ?? 0);
  }
  return code ?? 1;
}

function supervise(task: WorkerTask): void {
  const [command, ...args] = task.argv;
  const child = spawn(command, args, { env: childEnv(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  child.on("error", (err) => {
    process.stderr.write(`tirion-worker: failed to start ${command}: ${err.message}\n`);
    process.exitCode = SPAWN_FAILED_EXIT;
  });
  if (child.pid === undefined) {
    return;
  }
  const pid = child.pid;
  writePidFile(task.pidFile, pid);
  const forward = (): void => {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      // The group is already gone; the exit handler reports how the child ended.
    }
  };
  process.on("SIGTERM", forward);
  process.on("SIGINT", forward);
  child.on("close", (code, signal) => {
    rmSync(task.pidFile, { force: true });
    process.exitCode = exitCodeFor(code, signal);
  });
}

async function main(): Promise<void> {
  const parsed = parseTask(await readStdin());
  if (typeof parsed === "string") {
    process.stderr.write(`${parsed}\n`);
    process.exitCode = BAD_INPUT_EXIT;
    return;
  }
  supervise(parsed);
}

await main();
