// Kills the practice crew after every save it makes, restarts it, and checks that it ends as it does
// without a crash. Run with `npm run crash-sweep`; the name keeps it out of `npm test`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SqliteMemoryStore } from "@future-agi/omega-core";

import { verifyFile } from "../../src/log/runlog.ts";
import type { LogEvent } from "../../src/log/runlog.ts";
import { openStore } from "../../src/store/db.ts";

const HOOK = new URL("./hook.ts", import.meta.url).href;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CREW = path.join(ROOT, "bin", "night-shift.ts");
const CREW_TIMEOUT_MS = 60_000;
const STDERR_TAIL = 2000;

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  saves: string[];
}

interface EndState {
  mutants: Array<{
    key: string;
    status: string;
    attempts: number;
    reason: string | null;
    transitions: Array<{ from: string; to: string; reason: string | null }>;
  }>;
}

interface Outcome {
  state: EndState;
  sentBacks: number[];
  lessons: string[];
  lostLines: number;
}

interface Baseline extends Outcome {
  saves: string[];
}

interface Failure {
  n: number;
  save: string;
  why: string;
}

function readLines(file: string): string[] {
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.length > 0);
}

/** A save line without its number: `<file name> <operation>`. */
function described(line: string): string {
  return line.slice(line.indexOf(" ") + 1);
}

async function inTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runCrew(dir: string, cache: string, name: string, crashAt?: number): Promise<Exit> {
  const savesFile = path.join(dir, `${name}.saves`);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: dir,
    NIGHT_RUNS_DIR: path.join(dir, "runs"),
    FAKE_STEP_MS: "0",
    FAKE_SEND_BACK_EVERY: "2",
    FAKE_COACH: "1",
    NODE_COMPILE_CACHE: cache,
    SWEEP_SAVES: savesFile,
    ...(crashAt === undefined ? {} : { SWEEP_CRASH_AT: String(crashAt) }),
  };
  const args = ["--no-warnings", "--import", HOOK, CREW, "--seed-fake", "4"];
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL);
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, CREW_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`the ${name} crew ran longer than ${CREW_TIMEOUT_MS} ms`));
        return;
      }
      resolve({ code, signal, stderr, saves: readLines(savesFile) });
    });
  });
}

function endState(runsDir: string): EndState {
  const store = openStore(path.join(runsDir, "state.db"));
  try {
    const mutants = store.all().map(({ key, status, attempts, reason }) => ({
      key,
      status,
      attempts,
      reason,
      transitions: store.history(key).map((t) => ({ from: t.from, to: t.to, reason: t.reason })),
    }));
    return { mutants };
  } finally {
    store.close();
  }
}

async function lessonKeys(runsDir: string): Promise<string[]> {
  const memory = await SqliteMemoryStore.open(path.join(runsDir, "lessons.db"));
  try {
    const records = await memory.list("agent");
    return records.map((record) => String(record.metadata?.key)).sort((a, b) => a.localeCompare(b));
  } finally {
    memory.close();
  }
}

/** `assert.deepEqual` with both values in the message: the failure list carries only messages. */
function assertSame(actual: unknown, expected: unknown, what: string): void {
  assert.deepEqual(actual, expected, `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

function assertExitZero(run: Exit, what: string): void {
  assert.equal(run.code, 0, `${what} failed (code ${run.code}, signal ${run.signal}): ${run.stderr}`);
}

/** Reads what a finished run left behind, and checks what must hold of any run. */
async function outcomeOf(runsDir: string): Promise<Outcome> {
  const eventsFile = path.join(runsDir, "events.jsonl");
  const verified = verifyFile(eventsFile);
  assert.ok(verified.ok, `the event log is not intact: ${JSON.stringify(verified)}`);
  const events = readLines(eventsFile).map((line) => JSON.parse(line) as LogEvent);
  const state = endState(runsDir);
  const sentBacks = state.mutants.map(({ key }) => {
    const mine = events.filter((e) => e.data.key === key);
    const accepted = mine.filter((e) => e.type === "audit.accepted").length;
    assert.equal(accepted, 1, `${accepted} audit.accepted events for ${key}`);
    return mine.filter((e) => e.type === "audit.sent_back").length;
  });
  const lessons = await lessonKeys(runsDir);
  assert.equal(new Set(lessons).size, lessons.length, `a lesson key is saved twice: ${lessons.join(", ")}`);
  const lostLines = events.length - readLines(path.join(runsDir, "night-shift.log")).length;
  assert.ok(lostLines === 0 || lostLines === 1, `night-shift.log is ${lostLines} lines short of events.jsonl`);
  return { state, sentBacks, lessons, lostLines };
}

function checkEveryFileSaved(saves: string[]): void {
  const files = saves.map((line) => described(line).split(" ")[0]);
  for (const file of ["state.db", "journal.db", "lessons.db", "events.jsonl", "night-shift.log"]) {
    assert.ok(files.includes(file), `no save to ${file}`);
  }
  assert.ok(
    files.some((file) => /^[0-9a-f]{64}\.json$/.test(file)),
    "no save to a checkpoint file",
  );
}

function crashFree(cache: string): Promise<Baseline> {
  return inTempDir("mn-sweep-", async (dir) => {
    const run = await runCrew(dir, cache, "crash-free");
    assertExitZero(run, "the crash-free run");
    checkEveryFileSaved(run.saves);
    return { ...(await outcomeOf(path.join(dir, "runs"))), saves: run.saves };
  });
}

/** Crashes a crew after save `n`, restarts it and compares. Returns the readable lines lost. */
function crashAndRecover(cache: string, baseline: Baseline, n: number): Promise<number> {
  return inTempDir("mn-sweep-", async (dir) => {
    const crashed = await runCrew(dir, cache, "crashed", n);
    assert.equal(crashed.signal, "SIGKILL", `did not die by SIGKILL (code ${crashed.code}): ${crashed.stderr}`);
    assertSame(crashed.saves, baseline.saves.slice(0, n), "the saves before the crash differ");
    const restarted = await runCrew(dir, cache, "restarted");
    assertExitZero(restarted, "the restart");
    const outcome = await outcomeOf(path.join(dir, "runs"));
    assertSame(outcome.state, baseline.state, "the end state differs");
    assertSame(outcome.sentBacks, baseline.sentBacks, "the audit.sent_back counts differ");
    assertSame(outcome.lessons, baseline.lessons, "the lesson keys differ");
    return outcome.lostLines;
  });
}

async function sweep(cache: string, baseline: Baseline): Promise<{ lost: number; failures: Failure[] }> {
  const failures: Failure[] = [];
  let lost = 0;
  let next = 1;
  async function worker(): Promise<void> {
    while (next <= baseline.saves.length) {
      const n = next++;
      try {
        const lines = await crashAndRecover(cache, baseline, n);
        lost += lines;
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        failures.push({ n, save: described(baseline.saves[n - 1]), why });
      }
    }
  }
  const workers = Math.max(2, os.availableParallelism() - 2);
  await Promise.all(Array.from({ length: workers }, worker));
  failures.sort((a, b) => a.n - b.n);
  return { lost, failures };
}

function savesPerFile(saves: string[]): string {
  const counts = new Map<string, number>();
  for (const line of saves) {
    // Each mutant has its own checkpoint files: count them together.
    const file = described(line).split(" ")[0].replace(/^[0-9a-f]{64}/, "<checkpoint>");
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return [...counts].map(([file, count]) => `${file} ${count}`).join(", ");
}

test("the practice crew ends the same after a crash at any save", (t) =>
  inTempDir("mn-sweep-cache-", async (cache) => {
    const baseline = await crashFree(cache);
    const { lost, failures } = await sweep(cache, baseline);
    const total = baseline.saves.length;
    t.diagnostic(
      `${total} saves (${savesPerFile(baseline.saves)}); recovered from ${total - failures.length} of ${total} crashes; ` +
        `the readable log lost a line ${lost} times`,
    );
    const report = failures.map((f) => `N=${f.n} (${f.save}): ${f.why}`).join("\n");
    assert.equal(failures.length, 0, `${failures.length} crash points failed:\n${report}`);
  }));
