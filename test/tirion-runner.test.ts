import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { FileSubagentSessionStore } from "@future-agi/omega-core";

import { createTirionRunner, descendantGroups } from "../src/agents/tirion-runner.ts";

const FAKE = path.resolve(import.meta.dirname, "fixtures", "fake-tirion.ts");
const WORKER = path.resolve(import.meta.dirname, "..", "bin", "tirion-worker.ts");
const RUNNER = path.resolve(import.meta.dirname, "..", "src", "agents", "tirion-runner.ts");
const SLEEP_SCRIPT = "setInterval(() => {}, 1000)";
const BIG_SCRIPT = "process.stdout.write('x'.repeat(200000)); process.stderr.write('y'.repeat(100000));";

interface Dirs {
  root: string;
  runsDir: string;
  cwd: string;
  pidFile: string;
}

function makeDirs(): Dirs {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-runner-")));
  const cwd = path.join(root, "cwd");
  fs.mkdirSync(cwd);
  const runsDir = path.join(root, "runs");
  return { root, runsDir, cwd, pidFile: path.join(runsDir, "tirion.pid") };
}

async function withDirs(fn: (dirs: Dirs) => Promise<void>): Promise<void> {
  const dirs = makeDirs();
  try {
    await fn(dirs);
  } finally {
    fs.rmSync(dirs.root, { recursive: true, force: true });
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) {
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone, which is what the test wants.
  }
}

async function waitForPidFile(pidFile: string): Promise<number> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (fs.existsSync(pidFile)) {
      const pid = Number(fs.readFileSync(pidFile, "utf8"));
      if (Number.isInteger(pid) && pid > 0) {
        return pid;
      }
    }
    await delay(25);
  }
  throw new Error(`no pidfile at ${pidFile}`);
}

async function waitForExit(pid: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (isAlive(pid) && Date.now() < deadline) {
    await delay(25);
  }
}

/** Runs the worker by hand in its own process group, with a long-sleeping Tirion child; both outlive this test unless killed. */
function startWorkerBySelf(pidFile: string): number {
  const worker = spawn(process.execPath, [WORKER], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
  worker.stdin.end(JSON.stringify({ argv: [process.execPath, "-e", SLEEP_SCRIPT], pidFile }));
  worker.unref();
  return worker.pid as number;
}

function runWorker(stdin: string): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const worker = spawn(process.execPath, [WORKER], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    worker.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    worker.on("close", (code) => resolve({ code, stderr }));
    worker.stdin.end(stdin);
  });
}

test("run returns the exit code, stdout and stderr of a Tirion that succeeds", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    const previous = process.env.FAKE_TIRION_MODE;
    process.env.FAKE_TIRION_MODE = "write";
    try {
      const run = await runner.run({ argv: [process.execPath, FAKE, "--cd", dirs.cwd, "--session-id", "s1"], cwd: dirs.cwd, timeoutMs: 60_000 });
      assert.equal(run.exitCode, 0);
      const parsed = JSON.parse(run.stdout.trim()) as { session_id: string; final_text: string };
      assert.equal(parsed.session_id, "s1");
      assert.match(parsed.final_text, /killer\.test\.js/);
      assert.equal(run.stderr, "");
      assert.ok(fs.existsSync(path.join(dirs.cwd, "test", "killer.test.js")));
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      if (previous === undefined) {
        delete process.env.FAKE_TIRION_MODE;
      } else {
        process.env.FAKE_TIRION_MODE = previous;
      }
      runner.dispose();
    }
  }));

test("run works with a relative runsDir when Tirion runs in another directory", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: path.relative(process.cwd(), dirs.runsDir) });
    try {
      const argv = [process.execPath, "-e", "process.stdout.write('ran')"];
      const run = await runner.run({ argv, cwd: dirs.cwd, timeoutMs: 60_000 });
      assert.equal(run.exitCode, 0, run.stderr);
      assert.equal(run.stdout, "ran");
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      runner.dispose();
    }
  }));

test("run keeps a failing exit code and its stderr", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    try {
      const run = await runner.run({
        argv: [process.execPath, "-e", "console.error('boom'); process.exit(75)"],
        cwd: dirs.cwd,
        timeoutMs: 60_000,
      });
      assert.equal(run.exitCode, 75);
      assert.equal(run.stderr.trim(), "boom");
    } finally {
      runner.dispose();
    }
  }));

test("run returns the whole output of a payload over 64 KB", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    try {
      const run = await runner.run({ argv: [process.execPath, "-e", BIG_SCRIPT], cwd: dirs.cwd, timeoutMs: 60_000 });
      assert.equal(run.exitCode, 0);
      assert.equal(run.stdout.length, 200_000);
      assert.equal(run.stderr.length, 100_000);
      assert.ok(/^x+$/.test(run.stdout));
    } finally {
      runner.dispose();
    }
  }));

test("a command that cannot start ends with exit 127 and says why", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    try {
      const run = await runner.run({ argv: [path.join(dirs.root, "no-such-tirion")], cwd: dirs.cwd, timeoutMs: 60_000 });
      assert.equal(run.exitCode, 127);
      assert.match(run.stderr, /ENOENT/);
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      runner.dispose();
    }
  }));

test("a signal death maps to 128 + the signal number", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    try {
      const run = await runner.run({ argv: [process.execPath, "-e", "process.kill(process.pid, 'SIGKILL')"], cwd: dirs.cwd, timeoutMs: 60_000 });
      assert.equal(run.exitCode, 128 + os.constants.signals.SIGKILL);
    } finally {
      runner.dispose();
    }
  }));

test("a timeout gives exitCode null and leaves no process running", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    let pid: number | undefined;
    try {
      const pending = runner.run({ argv: [process.execPath, "-e", SLEEP_SCRIPT], cwd: dirs.cwd, timeoutMs: 1500 });
      pid = await waitForPidFile(dirs.pidFile);
      assert.ok(isAlive(pid));
      const run = await pending;
      assert.equal(run.exitCode, null);
      assert.equal(run.stderr, "killed after the timeout");
      await waitForExit(pid);
      assert.ok(!isAlive(pid));
    } finally {
      killGroup(pid);
      runner.dispose();
    }
  }));

test("killOrphan kills a Tirion left running by another process and removes the pidfile", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    const workerPid = startWorkerBySelf(dirs.pidFile);
    let pid: number | undefined;
    try {
      pid = await waitForPidFile(dirs.pidFile);
      assert.ok(isAlive(pid));
      assert.equal(await runner.killOrphan(), pid);
      assert.ok(!isAlive(pid));
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      killGroup(pid);
      killGroup(workerPid);
      runner.dispose();
    }
  }));

test("descendantGroups finds children and grandchildren, once per group, and leaves unrelated processes out", () => {
  const psOutput = [
    "    1     0     1",
    "  100     1   100",
    "  200   100   200",
    "  201   100   200",
    "  202   100   100",
    "  300   200   300",
    "  400     1   400",
    "  401   400   401",
    "",
  ].join("\n");
  assert.deepEqual(descendantGroups(psOutput, 100), [200, 300]);
});

test("descendantGroups ends on a parent loop and returns nothing for empty input", () => {
  assert.deepEqual(descendantGroups("10 30 10\n20 10 20\n30 20 30\n", 10), [20, 30]);
  assert.deepEqual(descendantGroups("", 10), []);
});

test("killOrphan also kills a command the Tirion started in its own process group", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    const childFile = path.join(dirs.root, "child.pid");
    const script = [
      "const { spawn } = require('node:child_process');",
      `const child = spawn(process.execPath, ['-e', ${JSON.stringify(SLEEP_SCRIPT)}], { detached: true, stdio: 'ignore' });`,
      `require('node:fs').writeFileSync(${JSON.stringify(childFile)}, String(child.pid));`,
      SLEEP_SCRIPT,
    ].join("\n");
    const leader = spawn(process.execPath, ["-e", script], { detached: true, stdio: "ignore" });
    const unrelated = spawn(process.execPath, ["-e", SLEEP_SCRIPT], { detached: true, stdio: "ignore" });
    let childPid: number | undefined;
    try {
      childPid = await waitForPidFile(childFile);
      fs.writeFileSync(dirs.pidFile, String(leader.pid));
      assert.ok(isAlive(childPid));

      assert.equal(await runner.killOrphan(), leader.pid);
      assert.ok(!isAlive(leader.pid as number));
      assert.ok(!isAlive(childPid));
      assert.ok(isAlive(unrelated.pid as number));
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      killGroup(childPid);
      killGroup(leader.pid);
      killGroup(unrelated.pid);
      runner.dispose();
    }
  }));

test("killOrphan returns undefined without a pidfile, with a stale pid and with a garbage pidfile", () =>
  withDirs(async (dirs) => {
    const runner = createTirionRunner({ runsDir: dirs.runsDir });
    try {
      assert.equal(await runner.killOrphan(), undefined);

      const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
      await new Promise((resolve) => dead.on("exit", resolve));
      fs.writeFileSync(dirs.pidFile, String(dead.pid));
      assert.equal(await runner.killOrphan(), undefined);
      assert.ok(!fs.existsSync(dirs.pidFile));

      fs.writeFileSync(dirs.pidFile, "not a pid");
      assert.equal(await runner.killOrphan(), undefined);
      assert.ok(!fs.existsSync(dirs.pidFile));
    } finally {
      runner.dispose();
    }
  }));

test("a crew SIGKILLed mid-run leaves a running session that the next runner marks failed", () =>
  withDirs(async (dirs) => {
    const script = path.join(dirs.root, "crew.ts");
    fs.writeFileSync(
      script,
      [
        `import { createTirionRunner } from ${JSON.stringify(RUNNER)};`,
        "const runner = createTirionRunner({ runsDir: process.argv[2] });",
        `void runner.run({ argv: [process.execPath, "-e", ${JSON.stringify(SLEEP_SCRIPT)}], cwd: process.argv[3], timeoutMs: 120000 });`,
        "",
      ].join("\n"),
    );
    const crew = spawn(process.execPath, [script, dirs.runsDir, dirs.cwd], { detached: true, stdio: "ignore" });
    crew.unref();
    const crewPid = crew.pid as number;
    let pid: number | undefined;
    const store = path.join(dirs.runsDir, "subagents.json");
    try {
      pid = await waitForPidFile(dirs.pidFile);
      killGroup(crewPid);
      const before = await new FileSubagentSessionStore(store).list();
      assert.deepEqual(before.map((r) => r.status), ["running"]);
      await waitForExit(crewPid);

      const runner = createTirionRunner({ runsDir: dirs.runsDir });
      try {
        assert.equal(await runner.killOrphan(), pid);
      } finally {
        runner.dispose();
      }
      const after = await new FileSubagentSessionStore(store).list();
      assert.deepEqual(after.map((r) => r.status), ["failed"]);
    } finally {
      killGroup(pid);
      killGroup(crewPid);
    }
  }));

test("the program the worker starts gets PATH but not SONAR_TOKEN", () =>
  withDirs(async (dirs) => {
    const previous = process.env.SONAR_TOKEN;
    process.env.SONAR_TOKEN = "dummy";
    try {
      const script = "console.log('sonar=' + ('SONAR_TOKEN' in process.env) + ' path=' + ('PATH' in process.env))";
      const worker = spawn(process.execPath, [WORKER], { stdio: ["pipe", "pipe", "inherit"] });
      let stdout = "";
      worker.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      const closed = new Promise((resolve) => worker.on("close", resolve));
      const pidFile = path.join(dirs.root, "env.pid");
      worker.stdin.end(JSON.stringify({ argv: [process.execPath, "-e", script], pidFile }));
      assert.equal(await closed, 0);
      assert.equal(stdout.trim(), "sonar=false path=true");
    } finally {
      if (previous === undefined) {
        delete process.env.SONAR_TOKEN;
      } else {
        process.env.SONAR_TOKEN = previous;
      }
    }
  }));

test("the worker exits 2 with a one-line message on bad stdin", async () => {
  for (const bad of ["not json", "{}", JSON.stringify({ argv: [], pidFile: "/tmp/x" }), JSON.stringify({ argv: ["node"] }), JSON.stringify({ argv: [1], pidFile: "/tmp/x" }), "null"]) {
    const result = await runWorker(bad);
    assert.equal(result.code, 2, bad);
    assert.match(result.stderr, /^tirion-worker: .*\n$/, bad);
  }
});
