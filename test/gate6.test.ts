import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { assertRemoteIsFork, audit, mergePr } from "../src/agents/gate6.ts";
import type { Gate6Deps } from "../src/agents/gate6.ts";
import { ensureWorktree } from "../src/git/worktree.ts";
import type { Worktree } from "../src/git/worktree.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant } from "../src/store/db.ts";

process.env.GIT_AUTHOR_NAME = "Test";
process.env.GIT_AUTHOR_EMAIL = "test@example.invalid";
process.env.GIT_COMMITTER_NAME = "Test";
process.env.GIT_COMMITTER_EMAIL = "test@example.invalid";
// The gates run `node --test` inside this test process: it must not inherit the parent runner's child context.
delete process.env.NODE_TEST_CONTEXT;

const FAKE_GH = path.resolve(import.meta.dirname, "fixtures", "fake-gh.ts");
const TOKEN = "sq-test-token";
const REPO = "aryamanraj2/picomatch";
const A_JS = "function big(x) { return x > 10; }\nmodule.exports = { big };\n";
const BASE_TEST = `const test = require("node:test");
const assert = require("node:assert");
const { big } = require("../src/a.js");
test("big(20)", () => {
  assert.strictEqual(big(20), true);
});
`;
const KILLING_TEST = `const test = require("node:test");
const assert = require("node:assert");
const { big } = require("../src/a.js");
test("big(10) is false", () => {
  assert.strictEqual(big(10), false);
});
`;
const WEAK_TEST = BASE_TEST.replace("big(20)", "big(20) again");
const SUITE = [process.execPath, "--test"];
const FAILING_SUITE = [process.execPath, "-e", "process.exit(1)"];
const PENDING: Reply = { status: 200, body: { projectStatus: { status: "NONE" } } };
const OK: Reply = { status: 200, body: { projectStatus: { status: "OK" } } };
const STATUS_PATH = "/api/qualitygates/project_status";
const LIST_PATH = "/api/project_pull_requests/list";
const STALE_SHA = "0".repeat(40);
const PR_KEYS = ["1", "2", "3", "4", "5"];

interface Reply {
  status: number;
  body?: unknown;
}

// "fresh" answers with the current head of the mutant branch for every PR key.
type ListReply = Reply | "fresh";

interface FetchCall {
  url: string;
  pathname: string;
  authorization: string | null;
}

interface Routes {
  statuses: Reply[];
  statusFallback: Reply;
  lists: ListReply[];
  listFallback: ListReply;
  head: () => string;
}

interface FakeFetch {
  fetch: typeof globalThis.fetch;
  calls: FetchCall[];
}

interface Options {
  maxSendBacks?: number; // default 0: a failed gate rejects at once
  replies?: Reply[]; // project_status answers, in order
  fallback?: Reply; // project_status answer once replies run out (default OK)
  lists?: ListReply[]; // project_pull_requests/list answers, in order
  listFallback?: ListReply; // default "fresh"
  pollTimeoutMs?: number; // default 10000: generous, so a loaded machine cannot time a passing test out
  testCommand?: string[];
}

interface Env {
  root: string;
  repoDir: string;
  remoteDir: string;
  ghState: string;
  logDir: string;
  mutant: Mutant;
  branch: string;
  wt: Worktree;
  fx: FakeFetch;
  deps: Gate6Deps;
}

function sh(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo(root: string): { repoDir: string; commit: string } {
  const repoDir = path.join(root, "repo");
  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "src", "a.js"), A_JS);
  fs.writeFileSync(path.join(repoDir, "test", "base.test.js"), BASE_TEST);
  sh(repoDir, ["init", "-q", "-b", "main"]);
  sh(repoDir, ["add", "-A"]);
  sh(repoDir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return { repoDir, commit: sh(repoDir, ["rev-parse", "HEAD"]) };
}

function makeBare(root: string, owner: string): string {
  const dir = path.join(root, "remotes", owner, "picomatch.git");
  fs.mkdirSync(dir, { recursive: true });
  sh(dir, ["init", "-q", "--bare", "-b", "master"]);
  return dir;
}

function headOf(repoDir: string, branch: string): string {
  return sh(repoDir, ["rev-parse", `refs/heads/${branch}`]);
}

function listReply(sha: string): Reply {
  return { status: 200, body: { pullRequests: PR_KEYS.map((key) => ({ key, commit: { sha } })) } };
}

function respond(reply: Reply): Response {
  return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
}

function makeFetch(routes: Routes): FakeFetch {
  const calls: FetchCall[] = [];
  const statuses = [...routes.statuses];
  const lists = [...routes.lists];
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const url = String(input);
    const pathname = new URL(url).pathname;
    calls.push({ url, pathname, authorization: headers.get("authorization") });
    if (pathname === LIST_PATH) {
      const next = lists.shift() ?? routes.listFallback;
      return respond(next === "fresh" ? listReply(routes.head()) : next);
    }
    return respond(statuses.shift() ?? routes.statusFallback);
  };
  return { fetch: fake, calls };
}

function callsTo(env: Env, pathname: string): FetchCall[] {
  return env.fx.calls.filter((c) => c.pathname === pathname);
}

async function setup(root: string, options: Options): Promise<Env> {
  const { repoDir, commit } = makeRepo(root);
  const remoteDir = makeBare(root, "aryamanraj2");
  sh(repoDir, ["remote", "add", "origin", remoteDir]);
  const worktreesDir = path.join(root, "worktrees");
  const logDir = path.join(root, "log");
  const ghState = path.join(root, "gh-state.json");
  process.env.FAKE_GH_STATE = ghState;
  process.env.FAKE_GH_REMOTE = remoteDir;
  const store = openStore(path.join(root, "state.db"));
  const log = openRunLog(logDir);
  const column = A_JS.indexOf("x > 10") + 1;
  const mutant = store.enqueue({
    repo: "example/target",
    commit,
    file: "src/a.js",
    line: 1,
    column,
    mutatorName: "EqualityOperator",
    replacement: "x >= 10",
    endLine: 1,
    endColumn: column + "x > 10".length,
  });
  for (const status of ["tested", "survived", "hunting", "auditing"] as const) {
    store.transition(mutant.key, status);
  }
  const wt = await ensureWorktree(repoDir, worktreesDir, mutant.key, commit, true);
  // Read once, on the first poll (after the push): a git spawn per list call would eat the short poll timeout.
  let head: string | undefined;
  const fx = makeFetch({
    statuses: options.replies ?? [],
    statusFallback: options.fallback ?? OK,
    lists: options.lists ?? [],
    listFallback: options.listFallback ?? "fresh",
    head: () => {
      head ??= headOf(repoDir, wt.branch);
      return head;
    },
  });
  const deps: Gate6Deps = {
    store,
    log,
    repoDir,
    worktreesDir,
    testCommand: options.testCommand ?? SUITE,
    githubRepo: REPO,
    baseBranch: "master",
    gh: [process.execPath, FAKE_GH],
    sonar: { projectKey: "aryamanraj2_picomatch", token: TOKEN },
    poll: { intervalMs: 1, timeoutMs: options.pollTimeoutMs ?? 10_000 },
    fetch: fx.fetch,
    sleep: () => Promise.resolve(),
    maxSendBacks: options.maxSendBacks ?? 0,
  };
  return { root, repoDir, remoteDir, ghState, logDir, mutant, branch: wt.branch, wt, fx, deps };
}

async function withEnv(fn: (env: Env) => Promise<void>, options: Options = {}): Promise<void> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-g6-")));
  let env: Env | undefined;
  try {
    env = await setup(root, options);
    await fn(env);
  } finally {
    delete process.env.FAKE_GH_STATE;
    delete process.env.FAKE_GH_REMOTE;
    delete process.env.FAKE_GH_MODE;
    env?.deps.log.close();
    env?.deps.store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeTest(env: Env, body: string): void {
  fs.writeFileSync(path.join(env.wt.dir, "test", "new.test.js"), body);
}

function statusOf(env: Env): Mutant {
  return env.deps.store.get(env.mutant.key) as Mutant;
}

function logEvents(env: Env): LogEvent[] {
  const file = path.join(env.logDir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0);
  return lines.map((l) => JSON.parse(l) as LogEvent);
}

function eventOf(env: Env, type: string): LogEvent | undefined {
  return logEvents(env).find((e) => e.type === type);
}

function ghCalls(env: Env): string[][] {
  const file = `${env.ghState}.args`;
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0);
  return lines.map((l) => JSON.parse(l) as string[]);
}

function ghCreates(env: Env): string[][] {
  return ghCalls(env).filter((argv) => argv[0] === "pr" && argv[1] === "create");
}

function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function seedPr(env: Env, number: number): string {
  const url = `https://github.com/${REPO}/pull/${number}`;
  fs.writeFileSync(env.ghState, JSON.stringify({ prs: [{ number, url, head: env.branch }] }));
  return url;
}

function ghPrCount(env: Env): number {
  const state = JSON.parse(fs.readFileSync(env.ghState, "utf8")) as { prs: unknown[] };
  return state.prs.length;
}

function remoteHasBranch(env: Env): boolean {
  return sh(env.remoteDir, ["branch", "--list", env.branch]).length > 0;
}

function allLogText(env: Env): string {
  return fs
    .readdirSync(env.logDir)
    .map((f) => fs.readFileSync(path.join(env.logDir, f), "utf8"))
    .join("\n");
}

function failureReason(result: { verdict: string; reason?: string }): string {
  assert.equal(result.verdict, "rejected");
  return result.reason ?? "";
}

const GATE_FAILED: Reply = {
  status: 200,
  body: {
    projectStatus: {
      status: "ERROR",
      conditions: [
        { status: "ERROR", metricKey: "new_violations", actualValue: "1", comparator: "GT", errorThreshold: "0" },
      ],
    },
  },
};

test("a failed quality gate is sent back with conditions and issues; the next round reuses the PR", async () => {
  const issues = Array.from({ length: 12 }, (_, i) => ({
    rule: "javascript:S1",
    component: "aryamanraj2_picomatch:test/new.test.js",
    line: i + 1,
    message: `issue ${i + 1}`,
  }));
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const first = await audit(env.deps, env.mutant.key);
      assert.equal(first.verdict, "sent-back");
      const reason = (first as { reason: string }).reason;
      assert.match(reason, /^gate 6: quality gate failed \(new_violations 1 GT 0\)\n/);
      assert.ok(reason.includes("\njavascript:S1 test/new.test.js:1 issue 1\n"), reason);
      assert.ok(reason.endsWith("issue 10"), reason);
      const query = new URL(callsTo(env, "/api/issues/search")[0].url).searchParams;
      assert.deepEqual(Object.fromEntries(query), {
        componentKeys: "aryamanraj2_picomatch",
        pullRequest: "1",
        resolved: "false",
        ps: "10",
      });
      assert.equal(statusOf(env).status, "hunting");
      assert.equal(statusOf(env).prUrl, null);

      // A crew that died before Omega journaled the result calls audit again.
      assert.deepEqual(await audit(env.deps, env.mutant.key), { verdict: "sent-back", reason });
      assert.equal(logEvents(env).filter((e) => e.type === "audit.sent_back").length, 1);

      env.deps.store.transition(env.mutant.key, "auditing");
      writeTest(env, KILLING_TEST.replace("big(10) is false", "big(10) is still false"));
      env.deps.fetch = makeFetch({
        statuses: [],
        statusFallback: OK,
        lists: [],
        listFallback: "fresh",
        head: () => headOf(env.repoDir, env.branch),
      }).fetch;
      assert.equal((await audit(env.deps, env.mutant.key)).verdict, "accepted");
      assert.equal(ghCreates(env).length, 1);
      assert.equal(ghPrCount(env), 1);
      assert.equal(statusOf(env).reason, null);
    },
    { maxSendBacks: 2, replies: [GATE_FAILED, { status: 200, body: { issues } }] },
  );
});

test("a failing issues request leaves the conditions alone as the reason", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      assert.deepEqual(await audit(env.deps, env.mutant.key), {
        verdict: "sent-back",
        reason: "gate 6: quality gate failed (new_violations 1 GT 0)",
      });
    },
    { maxSendBacks: 2, replies: [GATE_FAILED, { status: 500 }] },
  );
});

test("with maxSendBacks 0 a failed quality gate rejects", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      assert.match(failureReason(await audit(env.deps, env.mutant.key)), /^gate 6: quality gate failed/);
      assert.equal(env.deps.store.sendBacks(env.mutant.key), 0);
    },
    { maxSendBacks: 0, replies: [GATE_FAILED] },
  );
});

test("a quality gate timeout rejects at once even with send-backs left", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      assert.equal((await audit(env.deps, env.mutant.key)).verdict, "rejected");
      assert.equal(env.deps.store.sendBacks(env.mutant.key), 0);
    },
    { maxSendBacks: 2, fallback: { status: 503 }, pollTimeoutMs: 50 },
  );
});

test("happy path: push, open the PR, poll 404 / NONE / OK, accept", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const result = await audit(env.deps, env.mutant.key);
      const prUrl = `https://github.com/${REPO}/pull/1`;
      assert.deepEqual(result, { verdict: "accepted", prUrl });

      const row = statusOf(env);
      assert.equal(row.status, "accepted");
      assert.equal(row.prUrl, prUrl);

      assert.ok(remoteHasBranch(env));
      const head = sh(env.wt.dir, ["rev-parse", "HEAD"]);
      assert.equal(sh(env.remoteDir, ["rev-parse", `refs/heads/${env.branch}`]), head);
      assert.notEqual(head, env.mutant.commit);

      const creates = ghCreates(env);
      assert.equal(creates.length, 1);
      assert.equal(flagValue(creates[0], "--repo"), REPO);
      assert.equal(flagValue(creates[0], "--base"), "master");
      assert.equal(flagValue(creates[0], "--head"), env.branch);
      assert.match(flagValue(creates[0], "--title") ?? "", /^test: kill mutant [0-9a-f]{8} \(EqualityOperator at src\/a\.js:1\)$/);
      assert.ok(ghCalls(env).every((argv) => flagValue(argv, "--repo") === REPO));

      assert.equal(callsTo(env, STATUS_PATH).length, 3);
      assert.equal(callsTo(env, LIST_PATH).length, 3);
      assert.equal(env.fx.calls.length, 6);
      const listUrl = new URL(callsTo(env, LIST_PATH)[0].url);
      assert.equal(listUrl.searchParams.get("project"), "aryamanraj2_picomatch");
      const url = new URL(callsTo(env, STATUS_PATH)[0].url);
      assert.equal(url.searchParams.get("projectKey"), "aryamanraj2_picomatch");
      assert.equal(url.searchParams.get("pullRequest"), "1");
      assert.ok(env.fx.calls.every((c) => c.authorization === `Bearer ${TOKEN}`));

      const opened = eventOf(env, "audit.pr_opened");
      assert.equal(opened?.data.reused, false);
      assert.match(opened?.message ?? "", /PR #1 opened on aryamanraj2\/picomatch$/);
      assert.equal(opened?.data.prNumber, 1);
      assert.equal(eventOf(env, "audit.accepted")?.data.prUrl, prUrl);
    },
    { replies: [{ status: 404 }, PENDING, OK] },
  );
});

test("an existing PR for the branch is reused", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    const prUrl = seedPr(env, 4);
    const result = await audit(env.deps, env.mutant.key);
    assert.deepEqual(result, { verdict: "accepted", prUrl });
    assert.equal(ghCreates(env).length, 0);
    const opened = eventOf(env, "audit.pr_opened");
    assert.equal(opened?.data.reused, true);
    assert.match(opened?.message ?? "", /PR #4 reused on aryamanraj2\/picomatch$/);
    assert.equal(new URL(callsTo(env, STATUS_PATH)[0].url).searchParams.get("pullRequest"), "4");
  });
});

test("crash retry after the PR URL was stored skips gates, push and gh", async () => {
  await withEnv(
    async (env) => {
      const prUrl = `https://github.com/${REPO}/pull/5`;
      env.deps.store.setPrUrl(env.mutant.key, prUrl);
      const result = await audit(env.deps, env.mutant.key);
      assert.deepEqual(result, { verdict: "accepted", prUrl });
      assert.equal(statusOf(env).status, "accepted");
      assert.equal(ghCalls(env).length, 0);
      assert.equal(remoteHasBranch(env), false);
      assert.equal(eventOf(env, "audit.pr_opened"), undefined);
      assert.equal(new URL(callsTo(env, STATUS_PATH)[0].url).searchParams.get("pullRequest"), "5");
    },
    // A suite that always fails: if gates 1 to 5 ran, the mutant would be rejected.
    { testCommand: FAILING_SUITE },
  );
});

test("crash between pr create and setPrUrl leaves exactly one PR", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    seedPr(env, 1);
    assert.equal(statusOf(env).prUrl, null);
    const result = await audit(env.deps, env.mutant.key);
    assert.equal(result.verdict, "accepted");
    assert.equal(ghPrCount(env), 1);
    assert.equal(ghCreates(env).length, 0);
    assert.equal(statusOf(env).prUrl, `https://github.com/${REPO}/pull/1`);
  });
});

test("a failed quality gate rejects the mutant and names the metric", async () => {
  const failing: Reply = {
    status: 200,
    body: {
      projectStatus: {
        status: "ERROR",
        conditions: [
          { status: "OK", metricKey: "new_bugs", actualValue: "0", comparator: "GT", errorThreshold: "0" },
          { status: "ERROR", metricKey: "new_coverage", actualValue: "50", comparator: "LT", errorThreshold: "80" },
        ],
      },
    },
  };
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const result = await audit(env.deps, env.mutant.key);
      const reason = failureReason(result);
      assert.ok(reason.startsWith("gate 6: quality gate failed"), reason);
      assert.match(reason, /new_coverage/);
      assert.doesNotMatch(reason, /new_bugs/);
      const row = statusOf(env);
      assert.equal(row.status, "rejected");
      assert.equal(row.reason, reason);
      assert.equal(eventOf(env, "audit.rejected")?.data.gate, 6);
    },
    { replies: [failing] },
  );
});

test("a quality gate that never reports rejects the mutant after the timeout", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const result = await audit(env.deps, env.mutant.key);
      assert.ok(failureReason(result).startsWith("gate 6: quality gate not reported within"));
      assert.equal(statusOf(env).status, "rejected");
      assert.ok(env.fx.calls.length >= 2);
    },
    { fallback: { status: 503 }, pollTimeoutMs: 50 },
  );
});

test("a stale analysis is not read: pending until the list shows the pushed commit", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const result = await audit(env.deps, env.mutant.key);
      assert.equal(result.verdict, "accepted");
      const pushed = sh(env.remoteDir, ["rev-parse", `refs/heads/${env.branch}`]);
      assert.equal(pushed, headOf(env.repoDir, env.branch));
      assert.notEqual(pushed, env.mutant.commit);
      // project_status is read only once, after both stale lists.
      assert.deepEqual(
        env.fx.calls.map((c) => c.pathname),
        [LIST_PATH, LIST_PATH, LIST_PATH, STATUS_PATH],
      );
    },
    { lists: [listReply(STALE_SHA), listReply(STALE_SHA)] },
  );
});

test("a PR missing from the list never reaches project_status and times out", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      const result = await audit(env.deps, env.mutant.key);
      assert.ok(failureReason(result).startsWith("gate 6: quality gate not reported within"));
      assert.equal(statusOf(env).status, "rejected");
      assert.ok(callsTo(env, LIST_PATH).length >= 2);
      assert.equal(callsTo(env, STATUS_PATH).length, 0);
    },
    {
      listFallback: { status: 200, body: { pullRequests: [{ key: "9", commit: { sha: STALE_SHA } }, { key: "1" }] } },
      pollTimeoutMs: 50,
    },
  );
});

test("HTTP 401 on the PR list throws without leaking the token", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      await assert.rejects(
        () => audit(env.deps, env.mutant.key),
        (err: unknown) => {
          const message = String((err as Error).message);
          assert.match(message, /SonarQube rejected the token \(HTTP 401\)/);
          assert.ok(!message.includes(TOKEN));
          return true;
        },
      );
      assert.equal(callsTo(env, STATUS_PATH).length, 0);
      assert.equal(statusOf(env).status, "auditing");
      assert.ok(!allLogText(env).includes(TOKEN));
    },
    { listFallback: { status: 401 } },
  );
});

test("resuming with a stored PR URL also waits for the pushed commit", async () => {
  await withEnv(
    async (env) => {
      env.deps.store.setPrUrl(env.mutant.key, `https://github.com/${REPO}/pull/5`);
      const result = await audit(env.deps, env.mutant.key);
      assert.equal(result.verdict, "accepted");
      assert.deepEqual(
        env.fx.calls.map((c) => c.pathname),
        [LIST_PATH, LIST_PATH, STATUS_PATH],
      );
      assert.equal(ghCalls(env).length, 0);
    },
    { lists: [listReply(STALE_SHA)], testCommand: FAILING_SUITE },
  );
});

test("HTTP 401 throws, keeps the PR URL, and never leaks the token", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      await assert.rejects(
        () => audit(env.deps, env.mutant.key),
        (err: unknown) => {
          const message = String((err as Error).message);
          assert.match(message, /SonarQube rejected the token/);
          assert.ok(!message.includes(TOKEN));
          return true;
        },
      );
      const row = statusOf(env);
      assert.equal(row.status, "auditing");
      assert.equal(row.prUrl, `https://github.com/${REPO}/pull/1`);
      assert.ok(!allLogText(env).includes(TOKEN));
    },
    { fallback: { status: 401 } },
  );
});

test("HTTP 403 also throws and leaves the mutant auditing", async () => {
  await withEnv(
    async (env) => {
      env.deps.store.setPrUrl(env.mutant.key, `https://github.com/${REPO}/pull/2`);
      await assert.rejects(() => audit(env.deps, env.mutant.key), /SonarQube rejected the token/);
      assert.equal(statusOf(env).status, "auditing");
    },
    { fallback: { status: 403 } },
  );
});

test("network errors and unreadable bodies count as pending", async () => {
  await withEnv(async (env) => {
    env.deps.store.setPrUrl(env.mutant.key, `https://github.com/${REPO}/pull/3`);
    const replies: Array<() => Promise<Response>> = [
      () => Promise.reject(new Error("connect ECONNREFUSED")),
      () => Promise.resolve(new Response("not json", { status: 200 })),
      () => Promise.resolve(new Response(JSON.stringify({}), { status: 200 })),
      () => Promise.resolve(new Response(JSON.stringify(OK.body), { status: 200 })),
    ];
    let calls = 0;
    const head = headOf(env.repoDir, env.branch);
    env.deps.fetch = (input) => {
      if (new URL(String(input)).pathname === LIST_PATH) {
        return Promise.resolve(respond(listReply(head)));
      }
      return replies[Math.min(calls++, replies.length - 1)]();
    };
    const result = await audit(env.deps, env.mutant.key);
    assert.equal(result.verdict, "accepted");
    assert.equal(calls, 4);
  });
});

test("a failed condition list without ERROR entries still rejects", async () => {
  await withEnv(
    async (env) => {
      env.deps.store.setPrUrl(env.mutant.key, `https://github.com/${REPO}/pull/3`);
      const result = await audit(env.deps, env.mutant.key);
      assert.match(failureReason(result), /^gate 6: quality gate failed \(no failed condition listed\)$/);
    },
    { replies: [{ status: 200, body: { projectStatus: { status: "ERROR" } } }] },
  );
});

test("a PR URL on the upstream repo is refused and not stored", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    process.env.FAKE_GH_MODE = "upstream";
    await assert.rejects(() => audit(env.deps, env.mutant.key), /not a pull request on aryamanraj2\/picomatch/);
    const row = statusOf(env);
    assert.equal(row.prUrl, null);
    assert.equal(row.status, "auditing");
    assert.equal(env.fx.calls.length, 0);
  });
});

test("a failing gh call throws and leaves the mutant auditing", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    process.env.FAKE_GH_MODE = "fail";
    await assert.rejects(() => audit(env.deps, env.mutant.key), /gh pr list failed: fake gh: simulated failure/);
    assert.equal(statusOf(env).status, "auditing");
    assert.equal(statusOf(env).prUrl, null);
  });
});

test("an origin that is not the fork throws before any push or gh call", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    const upstream = makeBare(env.root, "micromatch");
    sh(env.repoDir, ["remote", "set-url", "origin", upstream]);
    await assert.rejects(() => audit(env.deps, env.mutant.key), /is not aryamanraj2\/picomatch/);
    assert.equal(sh(upstream, ["branch", "--list", env.branch]), "");
    assert.equal(remoteHasBranch(env), false);
    assert.equal(ghCalls(env).length, 0);
    assert.equal(statusOf(env).status, "auditing");
  });
});

test("assertRemoteIsFork accepts the fork's URL forms and rejects everything else", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-g6r-")));
  try {
    sh(root, ["init", "-q", "-b", "main"]);
    const accepted = [
      `https://github.com/${REPO}`,
      `https://github.com/${REPO}.git`,
      `git@github.com:${REPO}.git`,
      `/somewhere/remotes/${REPO}.git`,
      `/somewhere/remotes/${REPO}`,
    ];
    sh(root, ["remote", "add", "origin", "https://example.invalid/placeholder"]);
    for (const url of accepted) {
      sh(root, ["remote", "set-url", "origin", url]);
      await assertRemoteIsFork(root, "origin", REPO);
    }
    const rejected = [
      "https://github.com/micromatch/picomatch.git",
      "git@github.com:micromatch/picomatch.git",
      `https://github.com/evil/${REPO}`,
      `https://evil.example/${REPO}.git`,
      `/somewhere/remotes/micromatch/picomatch.git`,
    ];
    for (const url of rejected) {
      sh(root, ["remote", "set-url", "origin", url]);
      await assert.rejects(() => assertRemoteIsFork(root, "origin", REPO), /is not aryamanraj2\/picomatch/, url);
    }
    await assert.rejects(() => assertRemoteIsFork(root, "missing", REPO), /git remote get-url missing failed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a mutant that fails gate 4 never reaches the push or gh", async () => {
  await withEnv(async (env) => {
    writeTest(env, WEAK_TEST);
    const result = await audit(env.deps, env.mutant.key);
    assert.ok(failureReason(result).startsWith("gate 4:"));
    assert.equal(statusOf(env).status, "rejected");
    assert.equal(remoteHasBranch(env), false);
    assert.equal(ghCalls(env).length, 0);
    assert.equal(env.fx.calls.length, 0);
  });
});

test("a mutant that is not auditing is skipped without side effects", async () => {
  await withEnv(async (env) => {
    env.deps.store.transition(env.mutant.key, "rejected", { reason: "earlier" });
    const result = await audit(env.deps, env.mutant.key);
    assert.deepEqual(result, { verdict: "skipped", status: "rejected" });
    assert.equal(ghCalls(env).length, 0);
    assert.equal(env.fx.calls.length, 0);
  });
});

test("an unknown mutant key throws", async () => {
  await withEnv(async (env) => {
    await assert.rejects(() => audit(env.deps, "f".repeat(64)), /unknown mutant/);
  });
});

// ---- auto-merge ----

const CREW = path.resolve(import.meta.dirname, "fixtures", "gate6-crew.ts");
const PR_1 = `https://github.com/${REPO}/pull/1`;

function ghCommands(env: Env, command: "view" | "merge"): string[][] {
  return ghCalls(env).filter((argv) => argv[0] === "pr" && argv[1] === command);
}

/** Stores PR #1 on the mutant, as after a killed crew, with the fake PR's fields overridden. */
function storePr(env: Env, pr: Record<string, unknown> = {}, merges: string[] = []): string {
  const head = headOf(env.repoDir, env.branch);
  const seeded = { number: 1, url: PR_1, head: env.branch, headRefOid: head, ...pr };
  fs.writeFileSync(env.ghState, JSON.stringify({ prs: [seeded], merges }));
  env.deps.store.setPrUrl(env.mutant.key, PR_1);
  return head;
}

/** A PR for the branch that is not pushed yet: the fake reads its head from the bare remote. */
function seedScript(env: Env, merges: string[]): void {
  fs.writeFileSync(env.ghState, JSON.stringify({ prs: [{ number: 1, url: PR_1, head: env.branch }], merges }));
}

function assertAccepted(env: Env, merged: boolean, reason?: RegExp): void {
  assert.equal(statusOf(env).status, "accepted");
  const events = logEvents(env).filter((e) => e.type === "audit.accepted");
  assert.equal(events.length, 1);
  assert.equal(events[0].data.merged, merged);
  if (reason === undefined) {
    assert.match(events[0].message, /quality gate PASSED, merged into master$/);
    assert.equal(events[0].data.mergeCommit, "a".repeat(40));
  } else {
    assert.match(String(events[0].data.mergeReason), reason);
    assert.ok(events[0].message.endsWith(`, not merged: ${String(events[0].data.mergeReason)}`), events[0].message);
  }
}

async function runAutoMerge(env: Env): Promise<void> {
  env.deps.autoMerge = true;
  writeTest(env, KILLING_TEST);
  assert.deepEqual(await audit(env.deps, env.mutant.key), { verdict: "accepted", prUrl: PR_1 });
}

test("auto-merge: squash-merges the exact commit, only after the gate is OK", async () => {
  await withEnv(
    async (env) => {
      const mergesWhilePending: number[] = [];
      env.deps.sleep = () => {
        mergesWhilePending.push(ghCommands(env, "merge").length);
        return Promise.resolve();
      };
      await runAutoMerge(env);
      assert.deepEqual(mergesWhilePending, [0, 0]); // no merge while the gate was pending
      assert.equal(callsTo(env, STATUS_PATH).length, 3);
      const head = headOf(env.repoDir, env.branch);
      assert.deepEqual(ghCommands(env, "merge"), [
        ["pr", "merge", "1", "--repo", REPO, "--squash", "--match-head-commit", head],
      ]);
      assertAccepted(env, true);
    },
    { replies: [PENDING, PENDING, OK] },
  );
});

test("auto-merge: a failed gate never merges", async () => {
  await withEnv(
    async (env) => {
      env.deps.autoMerge = true;
      writeTest(env, KILLING_TEST);
      assert.equal((await audit(env.deps, env.mutant.key)).verdict, "rejected");
      assert.equal(ghCommands(env, "merge").length, 0);
    },
    { replies: [GATE_FAILED] },
  );
});

test("auto-merge: a timed-out gate never merges, and a failing gh view keeps polling", async () => {
  await withEnv(
    async (env) => {
      env.deps.autoMerge = true;
      process.env.FAKE_GH_MODE = "view-fail";
      writeTest(env, KILLING_TEST);
      assert.match(failureReason(await audit(env.deps, env.mutant.key)), /not reported within/);
      assert.equal(ghCommands(env, "merge").length, 0);
    },
    { fallback: PENDING, pollTimeoutMs: 50 },
  );
});

test("auto-merge: a PR already merged at our commit is accepted without a merge command", async () => {
  await withEnv(async (env) => {
    env.deps.autoMerge = true;
    storePr(env, { state: "MERGED", mergeCommit: { oid: "a".repeat(40) } });
    assert.equal((await audit(env.deps, env.mutant.key)).verdict, "accepted");
    assert.equal(ghCommands(env, "merge").length, 0);
    assertAccepted(env, true);
  });
});

const UNMERGEABLE: Array<[string, Record<string, unknown>, RegExp]> = [
  ["merged at another commit", { state: "MERGED", headRefOid: STALE_SHA }, /merged at another commit/],
  ["closed", { state: "CLOSED" }, /is closed/],
  ["wrong base", { base: "dev" }, /base is dev, not master/],
  ["wrong head", { headRefOid: STALE_SHA }, /head is not the commit/],
  ["conflicting", { mergeable: "CONFLICTING" }, /conflicts with master/],
];

for (const [name, pr, reason] of UNMERGEABLE) {
  test(`auto-merge: ${name} is accepted and left alone`, async () => {
    await withEnv(async (env) => {
      env.deps.autoMerge = true;
      storePr(env, pr);
      assert.equal((await audit(env.deps, env.mutant.key)).verdict, "accepted");
      assert.equal(ghCommands(env, "merge").length, 0);
      assertAccepted(env, false, reason);
    });
  });
}

test("auto-merge: a merge that fails once is tried again 5 seconds later", async () => {
  await withEnv(async (env) => {
    const sleeps: number[] = [];
    env.deps.sleep = (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    };
    seedScript(env, ["fail"]);
    await runAutoMerge(env);
    assert.equal(ghCommands(env, "merge").length, 2);
    assert.deepEqual(sleeps, [5000]);
    assertAccepted(env, true);
  });
});

test("auto-merge: a merge that always fails stops after 3 commands", async () => {
  await withEnv(async (env) => {
    seedScript(env, ["fail", "fail", "fail", "fail"]);
    await runAutoMerge(env);
    assert.equal(ghCommands(env, "merge").length, 3);
    assertAccepted(env, false, /^gh pr merge failed: GraphQL: Base branch was modified\. Review and try the merge again\.$/);
  });
});

test("auto-merge: a merge command that errors although GitHub merged counts as merged", async () => {
  await withEnv(async (env) => {
    seedScript(env, ["merge-then-fail"]);
    await runAutoMerge(env);
    assert.equal(ghCommands(env, "merge").length, 1);
    assertAccepted(env, true);
  });
});

test("mergePr never throws when gh pr view keeps failing", async () => {
  await withEnv(async (env) => {
    process.env.FAKE_GH_MODE = "view-fail";
    const result = await mergePr(env.deps, 1, STALE_SHA);
    assert.deepEqual(result, { merged: false, reason: "gh pr view failed: fake gh: view unavailable" });
    assert.equal(ghCommands(env, "view").length, 3);
    assert.equal(ghCommands(env, "merge").length, 0);
  });
});

test("auto-merge: a conflicting PR is rejected while the gate is pending", async () => {
  await withEnv(
    async (env) => {
      env.deps.autoMerge = true;
      writeTest(env, KILLING_TEST);
      fs.writeFileSync(
        env.ghState,
        JSON.stringify({ prs: [{ number: 1, url: PR_1, head: env.branch, mergeable: "CONFLICTING" }] }),
      );
      assert.equal(
        failureReason(await audit(env.deps, env.mutant.key)),
        "gate 6: the pull request conflicts with master, so SonarQube cannot analyze it",
      );
      assert.equal(callsTo(env, STATUS_PATH).length, 1);
      assert.equal(env.deps.store.sendBacks(env.mutant.key), 0);
      assert.equal(ghCommands(env, "merge").length, 0);
    },
    { maxSendBacks: 2, fallback: PENDING },
  );
});

for (const state of ["MERGED", "CLOSED"]) {
  test(`a ${state} PR from an earlier run is not reused`, async () => {
    await withEnv(async (env) => {
      writeTest(env, KILLING_TEST);
      fs.writeFileSync(env.ghState, JSON.stringify({ prs: [{ number: 1, url: PR_1, head: env.branch, state }] }));
      const result = await audit(env.deps, env.mutant.key);
      assert.deepEqual(result, { verdict: "accepted", prUrl: `https://github.com/${REPO}/pull/2` });
      assert.equal(ghCreates(env).length, 1);
    });
  });
}

test("with auto-merge off there is no pr view or pr merge, and the event is unchanged", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, KILLING_TEST);
      await audit(env.deps, env.mutant.key);
      assert.equal(ghCommands(env, "view").length + ghCommands(env, "merge").length, 0);
      const accepted = eventOf(env, "audit.accepted");
      assert.deepEqual(Object.keys(accepted?.data ?? {}).sort(), ["key", "prUrl"]);
      assert.match(accepted?.message ?? "", /quality gate PASSED$/);
    },
    { replies: [PENDING, OK] },
  );
});

test("auto-merge: a crew SIGKILLed right after the merge is finished by the next one, with one merge", async () => {
  await withEnv(async (env) => {
    writeTest(env, KILLING_TEST);
    seedScript(env, ["merge-then-kill"]);
    const configFile = path.join(env.root, "crew.json");
    const config = {
      key: env.mutant.key,
      dbPath: path.join(env.root, "state.db"),
      logDir: env.logDir,
      repoDir: env.repoDir,
      worktreesDir: env.deps.worktreesDir,
      testCommand: SUITE,
      fakeGh: FAKE_GH,
    };
    fs.writeFileSync(configFile, JSON.stringify(config));
    const runCrew = () => spawnSync(process.execPath, [CREW, configFile], { encoding: "utf8", timeout: 60_000 });

    const first = runCrew();
    assert.equal(first.signal, "SIGKILL", first.stderr);
    assert.equal(statusOf(env).status, "auditing");
    assert.equal(statusOf(env).prUrl, PR_1);
    assert.equal(eventOf(env, "audit.accepted"), undefined);

    const second = runCrew();
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(JSON.parse(second.stdout), { verdict: "accepted", prUrl: PR_1 });
    assert.equal(ghCommands(env, "merge").length, 1);
    assertAccepted(env, true);
    assert.equal(verifyFile(path.join(env.logDir, "events.jsonl")).ok, true);
  });
});
