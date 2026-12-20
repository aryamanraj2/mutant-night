import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(here);
const fixtureDir = path.join(here, "fixtures");
const fixtureReport = JSON.parse(fs.readFileSync(path.join(fixtureDir, "stryker-report.json"), "utf8")) as {
  files: Record<string, { source: string }>;
};

const SUITE_SOURCE = `const fs = require("node:fs");
const path = require("node:path");
fs.writeFileSync(path.join(__dirname, "suite-started"), "started\\n");
setTimeout(() => process.exit(0), 1500);
`;
const MIN_LINES = 80;
const LINE_FILLER = `// ${"x".repeat(77)}`;

interface Env {
  root: string;
  runsDir: string;
  childEnv: NodeJS.ProcessEnv;
  tirionState: string;
  suiteStarted: string;
}

// The fixture's own source has 2 lines but its mutants sit at lines 23 to 80. Gate 4 needs every
// position to exist, so the target file is the fixture source followed by filler comment lines.
function targetSource(): string {
  const lines = fixtureReport.files["lib/scan.js"].source.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  while (lines.length < MIN_LINES) {
    lines.push(LINE_FILLER);
  }
  return `${lines.join("\n")}\n`;
}

// Set explicitly so the test never depends on a global git identity (CI runners have none).
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

function git(cwd: string, args: string[]): void {
  execFileSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
    env: { ...process.env, ...GIT_IDENTITY },
  });
}

function makeTarget(root: string): string {
  const target = path.join(root, "target");
  fs.mkdirSync(path.join(target, "lib"), { recursive: true });
  fs.writeFileSync(path.join(target, "lib", "scan.js"), targetSource());
  git(target, ["init", "-q", "-b", "main"]);
  git(target, ["add", "-A"]);
  git(target, ["commit", "-q", "-m", "init"]);
  return target;
}

function makeEnv(): Env {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-real-crew-")));
  const runsDir = path.join(root, "runs");
  const suite = path.join(root, "suite.js");
  fs.writeFileSync(suite, SUITE_SOURCE);
  const tirionState = path.join(root, "tirion-state");
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...GIT_IDENTITY,
    NIGHT_RUNS_DIR: runsDir,
    TARGET_DIR: makeTarget(root),
    TARGET_REPO: "fake/picomatch",
    TARGET_FILE: "lib/scan.js",
    STRYKER_COMMAND: `${process.execPath} ${path.join(fixtureDir, "fake-stryker.ts")} reports/mutation/mutation.json`,
    TIRION_COMMAND: `${process.execPath} ${path.join(fixtureDir, "fake-tirion.ts")}`,
    FAKE_TIRION_MODE: "write",
    FAKE_TIRION_STATE: tirionState,
    TARGET_TEST_COMMAND: `${process.execPath} ${suite}`,
  };
  delete childEnv.NODE_TEST_CONTEXT;
  return { root, runsDir, childEnv, tirionState, suiteStarted: path.join(root, "suite-started") };
}

async function withEnv(fn: (env: Env) => Promise<void>): Promise<void> {
  const env = makeEnv();
  try {
    await fn(env);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
}

interface Crew {
  child: ChildProcess;
  exited: Promise<number | null>;
  output: () => string;
}

function startCrew(env: Env): Crew {
  const child = spawn(process.execPath, ["bin/night-shift.ts", "--real", "--max-units", "1"], {
    cwd: repoRoot,
    env: env.childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "";
  const collect = (chunk: Buffer): void => {
    text += chunk.toString("utf8");
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });
  return { child, exited, output: () => text };
}

function readEvents(runsDir: string): LogEvent[] {
  const file = path.join(runsDir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.pop(); // a crew may be mid-append: only complete lines count
  return lines.filter((l) => l.length > 0).map((l) => JSON.parse(l) as LogEvent);
}

function nextStatus(runsDir: string): string | undefined {
  if (!fs.existsSync(path.join(runsDir, "state.db"))) {
    return undefined;
  }
  const store = openStore(path.join(runsDir, "state.db"));
  try {
    return store.nextUnfinished()?.status;
  } finally {
    store.close();
  }
}

async function waitMidSuite(env: Env, crew: Crew): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!(nextStatus(env.runsDir) === "auditing" && fs.existsSync(env.suiteStarted))) {
    assert.ok(Date.now() < deadline, `timed out waiting for the suite to start\n${crew.output()}`);
    await sleep(25);
  }
}

function tirionCalls(env: Env): number {
  return Number(fs.readFileSync(env.tirionState, "utf8"));
}

function assertRejectedAtGate4(env: Env): void {
  const rejected = readEvents(env.runsDir).filter((e) => e.type === "audit.rejected");
  assert.equal(rejected.length, 1);
  const key = rejected[0].data.key as string;
  const store = openStore(path.join(env.runsDir, "state.db"));
  try {
    const mutant = store.get(key);
    assert.equal(mutant?.status, "rejected");
    assert.match(mutant?.reason ?? "", /^gate 4:/);
    assert.equal(mutant?.attempts, 1);
  } finally {
    store.close();
  }
  assert.equal(verifyFile(path.join(env.runsDir, "events.jsonl")).ok, true);
}

test("--real runs one mutant through the real Hunter and Auditor", { timeout: 120_000 }, () =>
  withEnv(async (env) => {
    const crew = startCrew(env);
    assert.equal(await crew.exited, 0, crew.output());
    assertRejectedAtGate4(env);
    assert.equal(tirionCalls(env), 1);
    const events = readEvents(env.runsDir);
    assert.equal(events.filter((e) => e.type === "hunt.done").length, 1);
    assert.equal(events.filter((e) => e.type === "unit.started").length, 1);
    assert.equal(events.filter((e) => e.type === "crew.done").length, 1);
  }));

test("--real survives a SIGKILL during the audit without repeating the Hunter", { timeout: 120_000 }, () =>
  withEnv(async (env) => {
    const first = startCrew(env);
    await waitMidSuite(env, first);
    first.child.kill("SIGKILL");
    await first.exited;
    assert.equal(tirionCalls(env), 1);

    const second = startCrew(env);
    assert.equal(await second.exited, 0, second.output());

    assert.equal(tirionCalls(env), 1);
    assertRejectedAtGate4(env);
    const events = readEvents(env.runsDir);
    const resumed = events.find((e) => e.type === "crew.resumed");
    assert.ok(resumed, "crew.resumed event");
    assert.equal(resumed.data.stage, "auditing");
  }));
