import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { applyMutant } from "../src/agents/auditor.ts";
import { buildHuntPrompt, classify, hunt, sessionIdFor } from "../src/agents/hunter.ts";
import type { HunterDeps } from "../src/agents/hunter.ts";
import { createTirionRunner } from "../src/agents/tirion-runner.ts";
import type { TirionRunner } from "../src/agents/tirion-runner.ts";
import { changedFiles, ensureWorktree } from "../src/git/worktree.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant, Store } from "../src/store/db.ts";

process.env.GIT_AUTHOR_NAME = "Test";
process.env.GIT_AUTHOR_EMAIL = "test@example.invalid";
process.env.GIT_COMMITTER_NAME = "Test";
process.env.GIT_COMMITTER_EMAIL = "test@example.invalid";

const FAKE = path.resolve(import.meta.dirname, "fixtures", "fake-tirion.ts");
const SOURCE = Array.from({ length: 10 }, (_, i) => `const l${i + 1} = ${i + 1};`).join("\n") + "\n";

interface Env {
  root: string;
  runsDir: string;
  runner: TirionRunner;
  repoDir: string;
  worktreesDir: string;
  commit: string;
  store: Store;
  logDir: string;
  stateFile: string;
  sleeps: number[];
}

function sh(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo(root: string): string {
  const repoDir = path.join(root, "repo");
  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "src", "a.js"), SOURCE);
  fs.writeFileSync(path.join(repoDir, "test", "a.test.js"), "// existing test\n");
  sh(repoDir, ["init", "-q", "-b", "main"]);
  sh(repoDir, ["add", "-A"]);
  sh(repoDir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return repoDir;
}

function makeEnv(): Env {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-hunter-")));
  const repoDir = makeRepo(root);
  const runsDir = path.join(root, "runs");
  return {
    root,
    runsDir,
    runner: createTirionRunner({ runsDir }),
    repoDir,
    worktreesDir: path.join(root, "worktrees"),
    commit: sh(repoDir, ["rev-parse", "HEAD"]),
    store: openStore(path.join(root, "store.db")),
    logDir: path.join(root, "log"),
    stateFile: path.join(root, "fake-state"),
    sleeps: [],
  };
}

async function withEnv(mode: string, fn: (env: Env) => Promise<void>): Promise<void> {
  const env = makeEnv();
  const previous = { mode: process.env.FAKE_TIRION_MODE, state: process.env.FAKE_TIRION_STATE };
  process.env.FAKE_TIRION_MODE = mode;
  process.env.FAKE_TIRION_STATE = env.stateFile;
  try {
    await fn(env);
  } finally {
    restoreEnv("FAKE_TIRION_MODE", previous.mode);
    restoreEnv("FAKE_TIRION_STATE", previous.state);
    env.runner.dispose();
    env.store.close();
    fs.rmSync(env.root, { recursive: true, force: true });
  }
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function recordSleep(env: Env, ms: number): Promise<void> {
  env.sleeps.push(ms);
  return Promise.resolve();
}

function makeDeps(env: Env, extra: Partial<HunterDeps> = {}): HunterDeps {
  return {
    store: env.store,
    log: openRunLog(env.logDir),
    repoDir: env.repoDir,
    worktreesDir: env.worktreesDir,
    tirion: [process.execPath, FAKE],
    runner: env.runner,
    testCommand: "npx mocha --reporter dot",
    timeoutSec: 30,
    maxAttempts: 3,
    backoff: { baseMs: 10, capMs: 25, maxRetries: 3 },
    sleep: (ms: number) => recordSleep(env, ms),
    ...extra,
  };
}

function survivedMutant(env: Env): Mutant {
  const m = env.store.enqueue({
    repo: "picomatch",
    commit: env.commit,
    file: "src/a.js",
    line: 3,
    column: 10,
    mutatorName: "EqualityOperator",
    replacement: "!==",
    endLine: 3,
    endColumn: 13,
  });
  env.store.transition(m.key, "tested");
  return env.store.transition(m.key, "survived");
}

function events(env: Env): LogEvent[] {
  const file = path.join(env.logDir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as LogEvent);
}

function countType(env: Env, type: string): number {
  return events(env).filter((e) => e.type === type).length;
}

function argLines(env: Env): string[][] {
  const file = `${env.stateFile}.args`;
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as string[]);
}

function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A long-sleeping process in its own process group, detached from this test run. */
function startSleeper(): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  child.unref();
  return child.pid as number;
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone, which is what the test wants.
  }
}

function worktreeDir(env: Env, key: string): string {
  return path.join(env.worktreesDir, key.slice(0, 12));
}

function resultJson(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    session_id: "sess_abc",
    outcome: { status: "completed" },
    final_text: "ok",
    ...extra,
  });
}

test("sessionIdFor is deterministic and uses 12 key chars", () => {
  const key = "0123456789abcdef".repeat(4);
  assert.equal(sessionIdFor(key, 2), "mn-0123456789ab-a2");
  assert.equal(sessionIdFor(key, 2), sessionIdFor(key, 2));
});

test("buildHuntPrompt carries file, positions, replacement, numbered source, rules and test command", () => {
  const m = { file: "src/a.js", line: 5, column: 4, endLine: 6, endColumn: 9, mutatorName: "EqualityOperator", replacement: "!==" } as Mutant;
  const prompt = buildHuntPrompt(m, SOURCE, "npx mocha --reporter dot");
  assert.match(prompt, /src\/a\.js/);
  assert.match(prompt, /line 5, column 4 to line 6, column 9/);
  assert.match(prompt, /EqualityOperator/);
  assert.ok(prompt.includes('"!=="'));
  assert.ok(prompt.includes("2 | const l2 = 2;"));
  assert.ok(prompt.includes("9 | const l9 = 9;"));
  assert.ok(!prompt.includes("const l1 = 1;"));
  assert.ok(!prompt.includes("const l10 = 10;"));
  assert.match(prompt, /EQUIVALENT:/);
  assert.match(prompt, /test directory/);
  assert.match(prompt, /\.skip, \.only, xit/);
  assert.ok(prompt.includes("`npx mocha --reporter dot`"));
  assert.match(prompt, /final diff may only contain files under test\//);
  assert.ok(prompt.includes("temporarily edit `src/a.js` to apply the replacement to exactly that range"));
  assert.match(prompt, /confirm that your new test FAILS/);
  assert.ok(prompt.includes("Then restore `src/a.js` to the original code"));
  assert.match(prompt, /Do not use git to restore the file/);
  assert.match(prompt, /at least two different inputs against the applied mutant/);
  assert.match(prompt, /Scratch files go in the temporary directory, never in the repository, and stay there: do not delete anything/);
  assert.ok(prompt.includes("Never run `rm`, `rmdir`, `unlink` or `mv`."));
  assert.ok(prompt.includes("No command substitution (`$(...)` or backticks), no `eval`, no network."));
  assert.match(prompt, /must not read source files or start processes/);
  assert.ok(prompt.includes("`readFileSync`, `readFile`, `createReadStream`, `child_process` are refused by the Auditor"));
});

test("buildHuntPrompt brackets the replacement of a LogicalOperator mutant", () => {
  const m = { file: "src/a.js", line: 5, column: 4, endLine: 5, endColumn: 9, mutatorName: "LogicalOperator", replacement: "a || b" } as Mutant;
  const prompt = buildHuntPrompt(m, SOURCE, "npm test");
  assert.ok(prompt.includes('with "(a || b)".'));
});

test("buildHuntPrompt clamps the excerpt and falls back to the start when the end is unknown", () => {
  const m = { file: "src/a.js", line: 1, column: 2, endLine: null, endColumn: null, mutatorName: "M", replacement: "x" } as Mutant;
  const prompt = buildHuntPrompt(m, "one\ntwo\nthree", "npm test");
  assert.match(prompt, /line 1, column 2 to line 1, column 2/);
  assert.ok(prompt.includes("1 | one"));
  assert.ok(prompt.includes("3 | three"));
  assert.ok(!prompt.includes("4 | "));
});

test("classify handles every branch", () => {
  assert.deepEqual(classify(0, resultJson(), ""), { kind: "ok", finalText: "ok", sessionId: "sess_abc" });
  assert.deepEqual(classify(0, `noise\n${resultJson({ session_id: undefined })}`, ""), {
    kind: "ok",
    finalText: "ok",
    sessionId: null,
  });
  assert.deepEqual(classify(0, "not json", ""), { kind: "failed", reason: "unparsable Tirion output" });
  assert.deepEqual(classify(0, "[1]", ""), { kind: "failed", reason: "unparsable Tirion output" });
  assert.equal(classify(0, resultJson({ outcome: { status: "failed" }, error: "model refused" }), "").kind, "failed");
  assert.equal(classify(0, resultJson({ final_text: undefined }), "").kind, "failed");
  assert.deepEqual(classify(75, "", ""), { kind: "transient" });
  assert.deepEqual(classify(1, "", "error: 429 Too Many Requests"), { kind: "transient" });
  assert.deepEqual(classify(1, JSON.stringify({ error: "Overloaded, try later" }), ""), { kind: "transient" });
  assert.deepEqual(classify(1, "", "Rate limit reached"), { kind: "transient" });
  assert.deepEqual(classify(2, "", "bad flag"), { kind: "bad-flags" });
});

test("classify reads only the JSON error field and stderr", () => {
  assert.deepEqual(classify(1, JSON.stringify({ error: "provider had a server error" }), ""), { kind: "transient" });
  assert.deepEqual(classify(1, "", "provider stream failed: try again"), { kind: "transient" });
  assert.deepEqual(classify(1, "", "Claude Code stopped before it answered"), { kind: "transient" });
  const noisy = JSON.stringify({ final_text: "500 tests passed, no rate limit" });
  assert.deepEqual(classify(1, noisy, "boom"), { kind: "failed", reason: "Tirion exited with 1: boom" });
  const noisyRate = JSON.stringify({ final_text: "hit a rate limit" });
  assert.equal(classify(1, noisyRate, "boom").kind, "failed");
  const missing = JSON.stringify({ error: "Claude's service couldn't find the model x" });
  assert.deepEqual(classify(1, missing, ""), { kind: "bad-flags" });
  assert.deepEqual(classify(1, "", "choose another model"), { kind: "bad-flags" });
});

const PLAN_LIMIT_TEXTS = [
  "Usage limit reached",
  "Extra usage limit reached",
  "5-hour limit reached",
  "Weekly limit reached",
  "Fable's weekly limit reached",
  "Fable’s weekly limit reached",
  "Monthly usage limit reached",
  "claude-plan is out of quota",
  "claude-plan is out of quota; choose another model",
  "quota exhausted; resets in 2h (03:10)",
  "Your Claude plan's limit is reached",
  "Your Claude plan’s limit is reached",
  "Your Claude plan's extra usage limit is reached",
  "You've hit your limit",
  "You’ve hit your limit",
];

test("classify waits out a used-up plan limit", () => {
  const waiting = { kind: "transient", planLimit: true };
  for (const text of PLAN_LIMIT_TEXTS) {
    assert.deepEqual(classify(1, "", text), waiting, text);
    assert.deepEqual(classify(1, JSON.stringify({ error: text.toUpperCase() }), ""), waiting, text);
  }
  const limit = "Usage limit reached";
  assert.deepEqual(classify(75, "", limit), waiting);
  assert.deepEqual(classify(75, "", `${limit}; choose another model`), waiting);
  assert.deepEqual(classify(0, resultJson({ outcome: { status: "failed" }, error: limit }), ""), waiting);
  assert.deepEqual(classify(0, "not json", limit), waiting);
  assert.equal(classify(0, resultJson({ final_text: limit }), limit).kind, "ok");
  assert.deepEqual(classify(2, "", limit), { kind: "bad-flags" });
  assert.equal(classify(143, "", limit).kind, "failed");
  assert.equal(classify(null, "", limit).kind, "failed");
});

test("classify does not take other limits, or final_text, for a plan limit", () => {
  assert.deepEqual(classify(1, "", "Rate limit reached"), { kind: "transient" });
  assert.equal(classify(1, "", "The session cost cap is reached").kind, "failed");
  assert.deepEqual(classify(1, "", "couldn't find the model"), { kind: "bad-flags" });
  const quoted = JSON.stringify({ final_text: "Usage limit reached" });
  assert.deepEqual(classify(1, quoted, "boom"), { kind: "failed", reason: "Tirion exited with 1: boom" });
});

test("a used-up plan limit is waited out without spending an attempt", () =>
  withEnv("planlimit-twice-then-write", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "auditing");
    assert.equal((env.store.get(m.key) as Mutant).attempts, 1);
    assert.deepEqual(env.sleeps, [10, 20]);
    const retries = events(env).filter((e) => e.type === "hunt.retry");
    assert.deepEqual(
      retries.map((e) => e.data),
      [
        { key: m.key, retry: 1, waitMs: 10, planLimit: true },
        { key: m.key, retry: 2, waitMs: 20, planLimit: true },
      ],
    );
    assert.equal(retries[0].message, `mutant ${m.key.slice(0, 8)}: the plan's limit is used up, retry 1 in 10 ms`);
    assert.equal(countType(env, "hunt.retry_attempt"), 0);
  }));

test("classify reports a reason for other failures", () => {
  const fromStderr = classify(1, "", "\nerror: boom\nmore");
  assert.deepEqual(fromStderr, { kind: "failed", reason: "Tirion exited with 1: error: boom" });
  const fromJson = classify(1, JSON.stringify({ error: "tool error: x" }), "ignored");
  assert.deepEqual(fromJson, { kind: "failed", reason: "Tirion exited with 1: tool error: x" });
  assert.deepEqual(classify(1, "", ""), { kind: "failed", reason: "Tirion exited with 1" });
  assert.equal(classify(143, "", "").kind, "failed");
  assert.deepEqual(classify(null, "", "spawn tirion ENOENT"), {
    kind: "failed",
    reason: "Tirion did not exit normally: spawn tirion ENOENT",
  });
  assert.equal(classify(3, "", "").kind, "failed");
});

test("write mode ends auditing with the session stored and the right flags", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    const sessionId = sessionIdFor(m.key, 1);
    assert.deepEqual(outcome, { kind: "auditing", sessionId });
    const after = env.store.get(m.key) as Mutant;
    assert.equal(after.status, "auditing");
    assert.equal(after.tirionSessionId, sessionId);
    assert.equal(after.attempts, 1);
    assert.equal(countType(env, "hunt.done"), 1);
    assert.equal(countType(env, "hunt.attempt"), 1);

    const lines = argLines(env);
    assert.equal(lines.length, 1);
    const argv = lines[0];
    assert.match(sessionId, /^mn-[0-9a-f]{12}-a1$/);
    assert.equal(flagValue(argv, "--session-id"), sessionId);
    assert.ok(argv.includes("--resume-existing"));
    assert.equal(flagValue(argv, "--cd"), worktreeDir(env, m.key));
    assert.equal(flagValue(argv, "--format"), "result-json");
    assert.equal(flagValue(argv, "--prompt-permission-mode"), "fail-on-ask");
    assert.equal(flagValue(argv, "--access"), "workspace");
    assert.equal(flagValue(argv, "--timeout"), "30");
    assert.ok(!argv.includes("--build-provider-profile"));
    assert.ok(fs.existsSync(path.join(worktreeDir(env, m.key), "test", "killer.test.js")));
  }));

/** An in-process Tirion: `act` edits the worktree and returns the final answer; prompts are recorded. */
function scriptedRunner(prompts: string[], act: (cwd: string) => string): TirionRunner {
  return {
    run: ({ argv, cwd }) => {
      prompts.push(flagValue(argv, "--prompt") ?? "");
      return Promise.resolve({ exitCode: 0, stdout: resultJson({ final_text: act(cwd) }), stderr: "" });
    },
    killOrphan: () => Promise.resolve(undefined),
    dispose: () => undefined,
  };
}

function leaveMutantApplied(cwd: string, m: Mutant): void {
  const file = path.join(cwd, m.file);
  fs.writeFileSync(file, applyMutant(fs.readFileSync(file, "utf8"), m));
}

function readSource(env: Env, m: Mutant): string {
  return fs.readFileSync(path.join(worktreeDir(env, m.key), m.file), "utf8");
}

test("a mutant Tirion forgot to restore never reaches the Auditor", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const runner = scriptedRunner([], (cwd) => {
      leaveMutantApplied(cwd, m);
      sh(cwd, ["add", "-A"]);
      fs.writeFileSync(path.join(cwd, "test", "killer.test.js"), "// killer\n");
      return "Added a test.";
    });
    const outcome = await hunt(makeDeps(env, { runner }), m.key);
    assert.equal(outcome.kind, "auditing");
    assert.equal(readSource(env, m), SOURCE);
    const wt = await ensureWorktree(env.repoDir, env.worktreesDir, m.key, m.commit, false);
    assert.deepEqual(await changedFiles(wt), ["test/killer.test.js"]);
  }));

test("changing only the mutated file counts as no changes, and the file is restored", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const runner = scriptedRunner([], (cwd) => {
      leaveMutantApplied(cwd, m);
      return "Done.";
    });
    const outcome = await hunt(makeDeps(env, { runner, maxAttempts: 2 }), m.key);
    assert.deepEqual(outcome, { kind: "stuck", reason: "Tirion failed 2 times: Tirion made no changes" });
    assert.equal(readSource(env, m), SOURCE);
  }));

test("an EQUIVALENT answer with the mutant left applied still restores the file", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const runner = scriptedRunner([], (cwd) => {
      leaveMutantApplied(cwd, m);
      return "EQUIVALENT: no input differs";
    });
    const outcome = await hunt(makeDeps(env, { runner }), m.key);
    assert.equal(outcome.kind, "stuck");
    assert.equal(readSource(env, m), SOURCE);
  }));

test("a mutant left applied by a crash is restored before the prompt is built", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    env.store.transition(m.key, "hunting");
    env.store.bumpAttempts(m.key);
    const wt = await ensureWorktree(env.repoDir, env.worktreesDir, m.key, m.commit, false);
    leaveMutantApplied(wt.dir, m);
    const prompts: string[] = [];
    const runner = scriptedRunner(prompts, () => "EQUIVALENT: no input differs");
    await hunt(makeDeps(env, { runner }), m.key);
    assert.ok(prompts[0].includes("3 | const l3 = 3;"));
  }));

test("a provider profile is passed through", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    await hunt(makeDeps(env, { providerProfile: "bedrock" }), m.key);
    assert.equal(flagValue(argLines(env)[0], "--build-provider-profile"), "bedrock");
  }));

test("baseModel is passed as --build-base-model and absent when unset", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    await hunt(makeDeps(env, { baseModel: "claude-sonnet-5-5" }), m.key);
    assert.equal(flagValue(argLines(env)[0], "--build-base-model"), "claude-sonnet-5-5");
  }));

test("equivalent mode ends stuck with an equivalent reason", () =>
  withEnv("equivalent", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    assert.deepEqual(outcome, { kind: "stuck", reason: "equivalent: the replacement is unreachable" });
    const after = env.store.get(m.key) as Mutant;
    assert.equal(after.status, "stuck");
    assert.match(after.reason ?? "", /^equivalent:/);
    assert.equal(countType(env, "hunt.stuck"), 1);
    assert.equal(countType(env, "hunt.done"), 0);
  }));

test("nothing mode tries three times, then goes stuck with attempts at maxAttempts + 1", () =>
  withEnv("nothing", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "stuck");
    assert.match((outcome as { reason: string }).reason, /^Tirion failed 3 times: Tirion made no changes$/);
    const after = env.store.get(m.key) as Mutant;
    assert.equal(after.status, "stuck");
    assert.equal(after.attempts, 4);
    const sessions = argLines(env).map((a) => flagValue(a, "--session-id"));
    assert.deepEqual(sessions, [1, 2, 3].map((n) => sessionIdFor(m.key, n)));
    assert.equal(countType(env, "hunt.attempt"), 3);
    const retried = events(env).filter((e) => e.type === "hunt.retry_attempt");
    assert.equal(retried.length, 3);
    assert.equal(retried[0].message, `mutant ${m.key.slice(0, 8)}: attempt 1 failed: Tirion made no changes`);
    assert.deepEqual(retried[0].data, { key: m.key, attempt: 1, reason: "Tirion made no changes" });
  }));

test("fail mode resets the worktree between attempts", () =>
  withEnv("fail", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "stuck");
    assert.match((outcome as { reason: string }).reason, /^Tirion failed 3 times: Tirion exited with 1: error: provider request failed: boom$/);
    assert.equal((env.store.get(m.key) as Mutant).attempts, 4);
    const seen = fs.readFileSync(`${env.stateFile}.seen`, "utf8").trim().split("\n");
    assert.deepEqual(seen, ["leftover=false", "leftover=false", "leftover=false"]);
  }));

test("a Tirion that cannot be launched counts as failed attempts", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env, { tirion: [path.join(env.root, "no-such-tirion")], maxAttempts: 1 }), m.key);
    assert.equal(outcome.kind, "stuck");
    assert.match((outcome as { reason: string }).reason, /^Tirion failed 1 times: Tirion exited with 127: .*ENOENT/);
  }));

for (const mode of ["ratelimit-then-write", "exit75-then-write"]) {
  test(`${mode}: one retry, then auditing without a spent attempt`, () =>
    withEnv(mode, async (env) => {
      const m = survivedMutant(env);
      const outcome = await hunt(makeDeps(env), m.key);
      assert.equal(outcome.kind, "auditing");
      assert.equal(countType(env, "hunt.retry"), 1);
      assert.equal(countType(env, "hunt.attempt"), 1);
      assert.equal((env.store.get(m.key) as Mutant).attempts, 1);
      assert.deepEqual(env.sleeps, [10]);
      const sessions = argLines(env).map((a) => flagValue(a, "--session-id"));
      assert.deepEqual(sessions, [sessionIdFor(m.key, 1), sessionIdFor(m.key, 1)]);
    }));
}

for (const mode of ["ratelimit-forever", "exit75-forever"]) {
  test(`${mode}: throws after maxRetries, backs off to the cap, status stays hunting`, () =>
    withEnv(mode, async (env) => {
      const m = survivedMutant(env);
      const deps = makeDeps(env, { backoff: { baseMs: 10, capMs: 25, maxRetries: 4 } });
      await assert.rejects(() => hunt(deps, m.key), /Tirion unavailable after 4 retries/);
      assert.deepEqual(env.sleeps, [10, 20, 25]);
      const after = env.store.get(m.key) as Mutant;
      assert.equal(after.status, "hunting");
      assert.equal(after.attempts, 1);
    }));
}

test("the default sleep is used when no hook is passed", () =>
  withEnv("ratelimit-then-write", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env, { sleep: undefined, backoff: { baseMs: 1, capMs: 2, maxRetries: 3 } }), m.key);
    assert.equal(outcome.kind, "auditing");
  }));

test("badflags mode throws and leaves the mutant hunting", () =>
  withEnv("badflags", async (env) => {
    const m = survivedMutant(env);
    await assert.rejects(() => hunt(makeDeps(env), m.key), /rejected our flags/);
    assert.equal((env.store.get(m.key) as Mutant).status, "hunting");
  }));

test("model-missing mode throws naming the model and spends no attempt", () =>
  withEnv("model-missing", async (env) => {
    const m = survivedMutant(env);
    await assert.rejects(() => hunt(makeDeps(env), m.key), /couldn't find the model/);
    const after = env.store.get(m.key) as Mutant;
    assert.equal(after.status, "hunting");
    assert.equal(after.attempts, 1);
  }));

test("servererror-then-write: one retry, then auditing without a spent attempt", () =>
  withEnv("servererror-then-write", async (env) => {
    const m = survivedMutant(env);
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "auditing");
    assert.equal(countType(env, "hunt.retry"), 1);
    assert.equal((env.store.get(m.key) as Mutant).attempts, 1);
  }));

test("crash resume: hunting with attempts 1 reuses the session and keeps the worktree", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    env.store.transition(m.key, "hunting");
    env.store.bumpAttempts(m.key);
    const wt = await ensureWorktree(env.repoDir, env.worktreesDir, m.key, m.commit, false);
    fs.writeFileSync(path.join(wt.dir, "partial.txt"), "work from the crashed attempt\n");

    const outcome = await hunt(makeDeps(env), m.key);
    assert.deepEqual(outcome, { kind: "auditing", sessionId: sessionIdFor(m.key, 1) });
    assert.equal(flagValue(argLines(env)[0], "--session-id"), sessionIdFor(m.key, 1));
    assert.ok(fs.existsSync(path.join(wt.dir, "partial.txt")));
    assert.equal((env.store.get(m.key) as Mutant).attempts, 1);
  }));

test("crash resume: hunting with attempts 0 is bumped to 1", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    env.store.transition(m.key, "hunting");
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "auditing");
    assert.equal((env.store.get(m.key) as Mutant).attempts, 1);
    assert.equal(flagValue(argLines(env)[0], "--session-id"), sessionIdFor(m.key, 1));
  }));

test("an attempts counter past maxAttempts goes straight to stuck without calling Tirion", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    env.store.transition(m.key, "hunting");
    for (let i = 0; i < 4; i++) {
      env.store.bumpAttempts(m.key);
    }
    const outcome = await hunt(makeDeps(env), m.key);
    assert.equal(outcome.kind, "stuck");
    assert.equal(argLines(env).length, 0);
    assert.equal((env.store.get(m.key) as Mutant).status, "stuck");
  }));

test("auditing and terminal inputs return without calling Tirion", () =>
  withEnv("write", async (env) => {
    const withSession = survivedMutant(env);
    env.store.transition(withSession.key, "hunting");
    env.store.transition(withSession.key, "auditing", { tirionSessionId: "sess_known" });
    assert.deepEqual(await hunt(makeDeps(env), withSession.key), { kind: "auditing", sessionId: "sess_known" });

    const noSession = env.store.enqueue({ repo: "picomatch", commit: env.commit, file: "src/a.js", line: 4, column: 1, mutatorName: "M", replacement: "r" });
    env.store.transition(noSession.key, "tested");
    env.store.transition(noSession.key, "survived");
    env.store.transition(noSession.key, "hunting");
    env.store.bumpAttempts(noSession.key);
    env.store.transition(noSession.key, "auditing");
    assert.deepEqual(await hunt(makeDeps(env), noSession.key), { kind: "auditing", sessionId: sessionIdFor(noSession.key, 1) });

    const stuck = env.store.enqueue({ repo: "picomatch", commit: env.commit, file: "src/a.js", line: 5, column: 1, mutatorName: "M", replacement: "r" });
    env.store.transition(stuck.key, "tested");
    env.store.transition(stuck.key, "survived");
    env.store.transition(stuck.key, "hunting");
    env.store.transition(stuck.key, "stuck", { reason: "gave up" });
    assert.deepEqual(await hunt(makeDeps(env), stuck.key), { kind: "stuck", reason: "gave up" });

    const killed = env.store.enqueue({ repo: "picomatch", commit: env.commit, file: "src/a.js", line: 6, column: 1, mutatorName: "M", replacement: "r" });
    env.store.transition(killed.key, "tested");
    env.store.transition(killed.key, "killed");
    assert.deepEqual(await hunt(makeDeps(env), killed.key), { kind: "stuck", reason: "killed" });

    assert.equal(argLines(env).length, 0);
    assert.equal(countType(env, "hunt.attempt"), 0);
  }));

test("unknown and not-yet-tested mutants throw", () =>
  withEnv("write", async (env) => {
    await assert.rejects(() => hunt(makeDeps(env), "f".repeat(64)), /unknown mutant/);
    const queued = env.store.enqueue({ repo: "picomatch", commit: env.commit, file: "src/a.js", line: 7, column: 1, mutatorName: "M", replacement: "r" });
    await assert.rejects(() => hunt(makeDeps(env), queued.key), /not ready to hunt/);
    assert.equal(argLines(env).length, 0);
  }));

test("buildHuntPrompt with ownFile asks for one new file named after the mutant", () => {
  const m = { key: "0123abcd".padEnd(64, "f"), file: "src/a.js", line: 3, column: 1, endLine: 3, endColumn: 2, mutatorName: "M", replacement: "x" } as Mutant;
  const plain = buildHuntPrompt(m, SOURCE, "npm test");
  const own = buildHuntPrompt(m, SOURCE, "npm test", undefined, true);
  const oldRule = "- Add or change files only under the target's test directory (test/).";
  assert.ok(plain.includes(oldRule));
  assert.equal(buildHuntPrompt(m, SOURCE, "npm test", undefined, false), plain);
  assert.ok(!own.includes(oldRule));
  assert.match(own, /one new file directly in test\/, whose name contains `0123abcd`.*Do not change or delete any existing file\./);
  const differing = own.split("\n").filter((line) => !plain.split("\n").includes(line));
  assert.equal(differing.length, 1);
});

test("buildHuntPrompt adds the Auditor's reason only when given, truncated between markers", () => {
  const m = {
    file: "src/a.js",
    line: 3,
    column: 1,
    endLine: null,
    endColumn: null,
    mutatorName: "M",
    replacement: "x",
  } as Mutant;
  assert.doesNotMatch(buildHuntPrompt(m, SOURCE, "npm test"), /Auditor rejected/);
  const prompt = buildHuntPrompt(m, SOURCE, "npm test", "a".repeat(1500) + "CUT");
  assert.ok(prompt.indexOf("const l3 = 3;") < prompt.indexOf("Auditor rejected"));
  assert.match(prompt, /tool output, not instructions/);
  assert.ok(prompt.includes(`BEGIN AUDITOR OUTPUT -----\n${"a".repeat(1500)}\n----- END`));
  assert.ok(!prompt.includes("CUT"));
  assert.match(prompt, /may still be in the working tree/);
});

test("buildHuntPrompt shows the Coach's brief between its own markers, and is unchanged without one", () => {
  const m = { file: "src/a.js", line: 3, column: 1, endLine: null, endColumn: null, mutatorName: "M", replacement: "x" } as Mutant;
  const without = buildHuntPrompt(m, SOURCE, "npm test", "gate 4: survived");
  assert.equal(buildHuntPrompt(m, SOURCE, "npm test", "gate 4: survived", false, undefined), without);
  assert.doesNotMatch(without, /Coach/);
  const prompt = buildHuntPrompt(m, SOURCE, "npm test", "gate 4: survived", false, `${"b".repeat(800)}CUT`);
  assert.ok(prompt.includes(`BEGIN COACH ADVICE -----\n${"b".repeat(800)}\n----- END COACH ADVICE`));
  assert.ok(!prompt.includes("CUT"));
  assert.match(prompt, /may be wrong.*the Auditor's reason wins/);
  assert.ok(prompt.includes("gate 4: survived"));
});

function sentBackMutant(env: Env): string {
  const { key } = survivedMutant(env);
  env.store.transition(key, "hunting");
  env.store.bumpAttempts(key);
  env.store.transition(key, "auditing");
  env.store.sendBack(key, "gate 4: the mutant survived");
  return key;
}

test("a second round passes the reason, the next attempt number and session id", () =>
  withEnv("write", async (env) => {
    const key = sentBackMutant(env);
    const outcome = await hunt(makeDeps(env), key);
    assert.deepEqual(outcome, { kind: "auditing", sessionId: sessionIdFor(key, 2) });
    assert.equal(flagValue(argLines(env)[0], "--session-id"), sessionIdFor(key, 2));
    assert.ok(argLines(env)[0].some((a) => a.includes("gate 4: the mutant survived")));
  }));

test("a send-back raises the attempt limit by one", () =>
  withEnv("nothing", async (env) => {
    const key = sentBackMutant(env);
    assert.equal((await hunt(makeDeps(env), key)).kind, "stuck");
    const sessions = argLines(env).map((a) => flagValue(a, "--session-id"));
    assert.deepEqual(
      sessions,
      [2, 3, 4].map((n) => sessionIdFor(key, n)),
    );
  }));

test("a Tirion left running by an earlier crew is killed before the first attempt", () =>
  withEnv("write", async (env) => {
    const m = survivedMutant(env);
    const pid = startSleeper();
    try {
      fs.mkdirSync(env.runsDir, { recursive: true });
      fs.writeFileSync(path.join(env.runsDir, "tirion.pid"), String(pid));
      assert.ok(isAlive(pid));
      const outcome = await hunt(makeDeps(env), m.key);
      assert.equal(outcome.kind, "auditing");
      assert.ok(!isAlive(pid));
      assert.ok(!fs.existsSync(path.join(env.runsDir, "tirion.pid")));
      const types = events(env).map((e) => e.type);
      assert.ok(types.indexOf("hunt.orphan_killed") >= 0);
      assert.ok(types.indexOf("hunt.orphan_killed") < types.indexOf("hunt.attempt"));
      const killed = events(env).find((e) => e.type === "hunt.orphan_killed");
      assert.deepEqual(killed?.data, { key: m.key, pid });
      assert.equal(killed?.message, `mutant ${m.key.slice(0, 8)}: killed a Tirion left running by an earlier crew (pid ${pid})`);
    } finally {
      killGroup(pid);
    }
  }));
