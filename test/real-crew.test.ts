import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant } from "../src/store/db.ts";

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
const TOKEN = "sq-test-token";
const SONAR_PROJECT = "fake_picomatch";
const STATUS_PATH = "/api/qualitygates/project_status";
const LIST_PATH = "/api/project_pull_requests/list";

interface SonarRequest {
  url: string;
  authorization: string | undefined;
}

// Stand-in for SonarQube Cloud. The test sets `status`; every request is recorded.
interface Sonar {
  url: string;
  status: string;
  remote: string; // the bare repo whose mutant branch head the PR list reports
  staleSha: string | undefined; // when set, the PR list reports this commit instead
  requests: SonarRequest[];
  close: () => Promise<void>;
}

interface Env {
  root: string;
  runsDir: string;
  childEnv: NodeJS.ProcessEnv;
  tirionState: string;
  suiteStarted: string;
  ghState: string;
  remote: string;
  sonar: Sonar;
}

interface EnvOptions {
  suite?: string;
  sonarStatus?: string;
  staleSha?: string;
}

// Exits 1 when lib/scan.js (in the worktree it runs in) differs from the committed original.
function killingSuiteSource(): string {
  return `const fs = require("node:fs");
const path = require("node:path");
fs.writeFileSync(path.join(__dirname, "suite-started"), "started\\n");
const original = ${JSON.stringify(targetSource())};
const current = fs.readFileSync(path.join(process.cwd(), "lib", "scan.js"), "utf8");
process.exit(current === original ? 0 : 1);
`;
}

// What the PR list reports as analyzed: the stale commit if the test set one, else the pushed mutant branch head.
function analyzedSha(sonar: Sonar): string | undefined {
  if (sonar.staleSha !== undefined) {
    return sonar.staleSha;
  }
  if (!fs.existsSync(sonar.remote)) {
    return undefined;
  }
  const heads = gitOut(sonar.remote, ["for-each-ref", "--format=%(objectname)", "refs/heads/mutant/"]);
  return heads === "" ? undefined : heads.split("\n")[0];
}

function replyJson(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function answerSonar(sonar: Sonar, req: IncomingMessage, res: ServerResponse): void {
  sonar.requests.push({ url: req.url ?? "", authorization: req.headers.authorization });
  const { pathname } = new URL(req.url ?? "/", "http://127.0.0.1");
  if (req.method === "GET" && pathname === STATUS_PATH) {
    replyJson(res, { projectStatus: { status: sonar.status } });
  } else if (req.method === "GET" && pathname === LIST_PATH) {
    const sha = analyzedSha(sonar);
    replyJson(res, { pullRequests: sha === undefined ? [] : [{ key: "1", commit: { sha } }] });
  } else {
    res.writeHead(404);
    res.end();
  }
}

async function startSonar(status: string, staleSha: string | undefined): Promise<Sonar> {
  const sonar: Sonar = { url: "", status, remote: "", staleSha, requests: [], close: () => Promise.resolve() };
  const server = http.createServer((req, res) => answerSonar(sonar, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the fake SonarQube server has no port");
  }
  sonar.url = `http://127.0.0.1:${address.port}`;
  sonar.close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return sonar;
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

function gitOut(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_IDENTITY } }).trim();
}

// The fork: a bare repo whose path ends in <owner>/<name>.git, which gate 6 accepts as the target repo.
function makeRemote(root: string, target: string): string {
  const remote = path.join(root, "remotes", "fake", "picomatch.git");
  fs.mkdirSync(remote, { recursive: true });
  git(remote, ["init", "-q", "--bare", "-b", "master"]);
  git(target, ["remote", "add", "origin", remote]);
  git(target, ["push", "-q", "origin", "master"]);
  return remote;
}

function makeTarget(root: string): string {
  const target = path.join(root, "target");
  fs.mkdirSync(path.join(target, "lib"), { recursive: true });
  fs.writeFileSync(path.join(target, "lib", "scan.js"), targetSource());
  git(target, ["init", "-q", "-b", "master"]);
  git(target, ["add", "-A"]);
  git(target, ["commit", "-q", "-m", "init"]);
  return target;
}

function makeEnv(sonar: Sonar, suiteSource: string): Env {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-real-crew-")));
  const runsDir = path.join(root, "runs");
  const suite = path.join(root, "suite.js");
  fs.writeFileSync(suite, suiteSource);
  const tirionState = path.join(root, "tirion-state");
  const ghState = path.join(root, "gh-state.json");
  const target = makeTarget(root);
  const remote = makeRemote(root, target);
  sonar.remote = remote;
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...GIT_IDENTITY,
    NIGHT_RUNS_DIR: runsDir,
    TARGET_DIR: target,
    TARGET_REPO: "fake/picomatch",
    TARGET_BASE_BRANCH: "master",
    TARGET_SONAR_PROJECT_KEY: SONAR_PROJECT,
    SONAR_TOKEN: TOKEN,
    SONAR_URL: sonar.url,
    GH_COMMAND: `${process.execPath} ${path.join(fixtureDir, "fake-gh.ts")}`,
    FAKE_GH_STATE: ghState,
    GATE6_POLL_INTERVAL_MS: "100",
    GATE6_TIMEOUT_MS: "30000",
    TARGET_FILE: "lib/scan.js",
    STRYKER_COMMAND: `${process.execPath} ${path.join(fixtureDir, "fake-stryker.ts")} reports/mutation/mutation.json`,
    TIRION_COMMAND: `${process.execPath} ${path.join(fixtureDir, "fake-tirion.ts")}`,
    FAKE_TIRION_MODE: "write",
    FAKE_TIRION_STATE: tirionState,
    TARGET_TEST_COMMAND: `${process.execPath} ${suite}`,
  };
  delete childEnv.NODE_TEST_CONTEXT;
  return { root, runsDir, childEnv, tirionState, suiteStarted: path.join(root, "suite-started"), ghState, remote, sonar };
}

async function withEnv(fn: (env: Env) => Promise<void>, options: EnvOptions = {}): Promise<void> {
  const sonar = await startSonar(options.sonarStatus ?? "NONE", options.staleSha);
  const env = makeEnv(sonar, options.suite ?? SUITE_SOURCE);
  try {
    await fn(env);
  } finally {
    await sonar.close();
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
  let store: ReturnType<typeof openStore> | undefined;
  try {
    store = openStore(path.join(runsDir, "state.db"));
    return store.nextUnfinished()?.status;
  } catch (err) {
    // The crew may be creating the database right now, and switching to WAL ignores busy_timeout.
    if (err instanceof Error && err.message.includes("database is locked")) {
      return undefined;
    }
    throw err;
  } finally {
    store?.close();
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
    env.childEnv.HUNT_MAX_SEND_BACKS = "0";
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
    env.childEnv.HUNT_MAX_SEND_BACKS = "0";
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

function storedPrUrl(runsDir: string): string | null | undefined {
  if (!fs.existsSync(path.join(runsDir, "state.db"))) {
    return undefined;
  }
  const store = openStore(path.join(runsDir, "state.db"));
  try {
    return store.nextUnfinished()?.prUrl;
  } finally {
    store.close();
  }
}

async function waitForPrUrl(env: Env, crew: Crew): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!storedPrUrl(env.runsDir)) {
    assert.ok(Date.now() < deadline, `timed out waiting for the PR URL in the store\n${crew.output()}`);
    await sleep(25);
  }
}

function acceptedMutant(env: Env): Mutant {
  const accepted = readEvents(env.runsDir).filter((e) => e.type === "audit.accepted");
  assert.equal(accepted.length, 1);
  const store = openStore(path.join(env.runsDir, "state.db"));
  try {
    const mutant = store.get(accepted[0].data.key as string);
    assert.ok(mutant, "the accepted mutant is in the store");
    return mutant;
  } finally {
    store.close();
  }
}

function ghPrCount(env: Env): number {
  return (JSON.parse(fs.readFileSync(env.ghState, "utf8")) as { prs: unknown[] }).prs.length;
}

function ghCalls(env: Env): string[][] {
  const lines = fs.readFileSync(`${env.ghState}.args`, "utf8").split("\n");
  return lines.filter((l) => l.length > 0).map((l) => JSON.parse(l) as string[]);
}

function assertNoToken(env: Env, crews: Crew[]): void {
  for (const entry of fs.readdirSync(env.runsDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      const text = fs.readFileSync(path.join(env.runsDir, entry.name), "utf8");
      assert.ok(!text.includes(TOKEN), `${entry.name} contains the token`);
    }
  }
  for (const crew of crews) {
    assert.ok(!crew.output().includes(TOKEN), "captured child output contains the token");
  }
}

test("--real accepts a mutant after gate 6: branch pushed, PR opened, quality gate OK", { timeout: 120_000 }, () =>
  withEnv(
    async (env) => {
      const crew = startCrew(env);
      assert.equal(await crew.exited, 0, crew.output());

      const mutant = acceptedMutant(env);
      assert.equal(mutant.status, "accepted");
      assert.equal(mutant.prUrl, "https://github.com/fake/picomatch/pull/1");
      const branches = gitOut(env.remote, ["for-each-ref", "--format=%(refname)", "refs/heads/mutant/"]).split("\n");
      assert.equal(branches.length, 1);
      assert.match(branches[0], /^refs\/heads\/mutant\/[0-9a-f]{12}$/);
      assert.equal(ghPrCount(env), 1);

      const requests = env.sonar.requests.map((r) => ({ ...r, parsed: new URL(r.url, env.sonar.url) }));
      assert.ok(requests.every((r) => r.authorization === `Bearer ${TOKEN}`));
      const lists = requests.filter((r) => r.parsed.pathname === LIST_PATH);
      assert.ok(lists.length >= 1, "SonarQube was asked for the PR list");
      assert.ok(lists.every((r) => r.parsed.searchParams.get("project") === SONAR_PROJECT));
      const statuses = requests.filter((r) => r.parsed.pathname === STATUS_PATH);
      assert.ok(statuses.length >= 1, "SonarQube was asked for the quality gate");
      for (const request of statuses) {
        assert.equal(request.parsed.searchParams.get("pullRequest"), "1");
        assert.equal(request.parsed.searchParams.get("projectKey"), SONAR_PROJECT);
      }

      const types = readEvents(env.runsDir).map((e) => e.type);
      assert.ok(types.includes("audit.pr_opened"));
      assert.ok(types.includes("audit.accepted"));
      assert.equal(verifyFile(path.join(env.runsDir, "events.jsonl")).ok, true);
      assertNoToken(env, [crew]);
    },
    { suite: killingSuiteSource(), sonarStatus: "OK" },
  ));

test("--real survives a SIGKILL while polling the quality gate without a second PR", { timeout: 120_000 }, () =>
  withEnv(
    async (env) => {
      const first = startCrew(env);
      await waitForPrUrl(env, first);
      first.child.kill("SIGKILL");
      await first.exited;
      // The gate says OK all along, but the analysis is of an older commit: it must not have been accepted.
      assert.equal(readEvents(env.runsDir).filter((e) => e.type === "audit.accepted").length, 0);
      env.sonar.staleSha = undefined;

      const second = startCrew(env);
      assert.equal(await second.exited, 0, second.output());

      assert.equal(tirionCalls(env), 1);
      assert.equal(ghPrCount(env), 1);
      const creates = ghCalls(env).filter((argv) => argv[0] === "pr" && argv[1] === "create");
      assert.equal(creates.length, 1);
      const mutant = acceptedMutant(env);
      assert.equal(mutant.status, "accepted");
      assert.equal(mutant.attempts, 1);
      const resumed = readEvents(env.runsDir).find((e) => e.type === "crew.resumed");
      assert.ok(resumed, "crew.resumed event");
      assert.equal(resumed.data.stage, "auditing");
      assert.equal(verifyFile(path.join(env.runsDir, "events.jsonl")).ok, true);
      assertNoToken(env, [first, second]);
    },
    { suite: killingSuiteSource(), sonarStatus: "OK", staleSha: "0".repeat(40) },
  ));
