import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { applyMutant, checkFiles, checkOwnFile, checkPatch, runGates } from "../src/agents/auditor.ts";
import type { AuditorDeps } from "../src/agents/auditor.ts";
import { ensureWorktree } from "../src/git/worktree.ts";
import type { Worktree } from "../src/git/worktree.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant } from "../src/store/db.ts";

process.env.GIT_AUTHOR_NAME = "Test";
process.env.GIT_AUTHOR_EMAIL = "test@example.invalid";
process.env.GIT_COMMITTER_NAME = "Test";
process.env.GIT_COMMITTER_EMAIL = "test@example.invalid";
// The gates run `node --test` inside this test process: it must not inherit the parent runner's child context.
delete process.env.NODE_TEST_CONTEXT;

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
const SAME_AS_BASE_TEST = BASE_TEST.replace("big(20)", "big(20) again");
const FAILING_TEST = KILLING_TEST.replace("big(10), false", "big(10), true");
const ONLY_TEST = KILLING_TEST.replace("test(", "test.only(");
const SUITE = [process.execPath, "--test"];

interface Env {
  root: string;
  repoDir: string;
  worktreesDir: string;
  commit: string;
  mutant: Mutant;
  wt: Worktree;
  deps: AuditorDeps;
  logDir: string;
}

function sh(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo(root: string, target: Target): { repoDir: string; commit: string } {
  const repoDir = path.join(root, "repo");
  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "src", "a.js"), target.source);
  fs.writeFileSync(path.join(repoDir, "test", "base.test.js"), target.baseTest);
  sh(repoDir, ["init", "-q", "-b", "main"]);
  sh(repoDir, ["add", "-A"]);
  sh(repoDir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return { repoDir, commit: sh(repoDir, ["rev-parse", "HEAD"]) };
}

interface Target {
  source: string;
  baseTest: string;
  expression: string; // the part of `source` the mutant replaces
  mutatorName: string;
  replacement: string;
}

const A_TARGET: Target = {
  source: A_JS,
  baseTest: BASE_TEST,
  expression: "x > 10",
  mutatorName: "EqualityOperator",
  replacement: "x >= 10",
};

async function setup(root: string, overrides: Partial<AuditorDeps> = {}, target: Target = A_TARGET): Promise<Env> {
  const { repoDir, commit } = makeRepo(root, target);
  const worktreesDir = path.join(root, "worktrees");
  const logDir = path.join(root, "log");
  const store = openStore(path.join(root, "state.db"));
  const log = openRunLog(logDir);
  const column = target.source.indexOf(target.expression) + 1;
  const enqueued = store.enqueue({
    repo: "example/target",
    commit,
    file: "src/a.js",
    line: 1,
    column,
    mutatorName: target.mutatorName,
    replacement: target.replacement,
    endLine: 1,
    endColumn: column + target.expression.length,
  });
  for (const status of ["tested", "survived", "hunting", "auditing"] as const) {
    store.transition(enqueued.key, status);
  }
  const wt = await ensureWorktree(repoDir, worktreesDir, enqueued.key, commit, true);
  const deps: AuditorDeps = { store, log, repoDir, worktreesDir, testCommand: SUITE, maxSendBacks: 0, ...overrides };
  return { root, repoDir, worktreesDir, commit, mutant: enqueued, wt, deps, logDir };
}

async function withEnv(fn: (env: Env) => Promise<void>, overrides: Partial<AuditorDeps> = {}, target?: Target): Promise<void> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-aud-")));
  let env: Env | undefined;
  try {
    env = await setup(root, overrides, target);
    await fn(env);
  } finally {
    env?.deps.log.close();
    env?.deps.store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeTest(env: Env, name: string, body: string): void {
  fs.writeFileSync(path.join(env.wt.dir, "test", name), body);
}

function readSource(env: Env): string {
  return fs.readFileSync(path.join(env.wt.dir, "src", "a.js"), "utf8");
}

function markerOf(env: Env): string {
  return path.join(env.worktreesDir, `${env.mutant.key.slice(0, 12)}.mutant-applied`);
}

function statusOf(env: Env): string | undefined {
  return env.deps.store.get(env.mutant.key)?.status;
}

function logTypes(env: Env): string[] {
  const file = path.join(env.logDir, "events.jsonl");
  if (!fs.existsSync(file)) {
    return [];
  }
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0);
  return lines.map((l) => (JSON.parse(l) as { type: string }).type);
}

function patchOf(file: string, lines: string[]): string {
  const header = `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,1 @@\n`;
  return `${header}${lines.join("\n")}\n`;
}

function failureReason(result: ReturnType<typeof checkPatch>): string {
  assert.equal(result.ok, false);
  return result.ok ? "" : result.reason;
}

// ---- gate 1 ----

test("checkFiles accepts test-only changes", () => {
  assert.deepEqual(checkFiles(["test/new.test.js", "test/sub/other.js"], ["test/"]), { ok: true });
  assert.deepEqual(checkFiles(["spec/a.js"], ["spec"]), { ok: true });
});

test("checkFiles rejects production code, config and an empty list", () => {
  const prod = checkFiles(["test/new.test.js", "src/a.js"], ["test/"]);
  assert.equal(prod.ok, false);
  assert.match(failureReason(prod), /src\/a\.js/);
  for (const file of [
    "test/package.json",
    "package.json",
    "test/.mocharc.json",
    "package-lock.json",
    "test/yarn.lock",
    "pnpm-lock.yaml",
    "npm-shrinkwrap.json",
    "test/.c8rc.json",
    ".nycrc",
    "test/eslint.config.js",
    "stryker.conf.json",
    "sonar-project.properties",
  ]) {
    assert.equal(checkFiles([file], ["test/", ""]).ok, false, file);
  }
  const empty = checkFiles([], ["test/"]);
  assert.deepEqual(empty, { ok: false, gate: 1, reason: "no test written" });
});

// ---- gate 2 ----

test("checkPatch rejects every forbidden added pattern and names the file", () => {
  for (const added of [
    'it.skip("x", () => {});',
    'it.only("x", () => {});',
    'xit("x", () => {});',
    'xdescribe("x", () => {});',
    'xtest("x", () => {});',
    "// NOSONAR",
    "/* istanbul ignore next */",
    "/* c8 ignore next */",
    "/* eslint-disable */",
  ]) {
    const result = checkPatch(patchOf("test/new.test.js", [`+${added}`]));
    assert.equal(result.ok, false, added);
    assert.equal(result.ok ? 0 : result.gate, 2);
    assert.match(failureReason(result), /test\/new\.test\.js/);
  }
});

test("checkPatch rejects a removed assertion", () => {
  for (const removed of ["assert.equal(a, b);", "expect(a).toBe(b);", "a.should.equal(b);"]) {
    const result = checkPatch(patchOf("test/base.test.js", [`-  ${removed}`, "+  noop();"]));
    assert.match(failureReason(result), /assertion removed .* test\/base\.test\.js/);
  }
});

test("checkPatch accepts a clean patch and ignores look-alikes", () => {
  const clean = patchOf("test/new.test.js", ["+assert.equal(big(10), false);", "+process.exit(0);", "-const unused = 1;"]);
  assert.deepEqual(checkPatch(clean), { ok: true });
  assert.deepEqual(checkPatch(""), { ok: true });
  // File headers are not content lines, even when a header path looks like a pattern.
  assert.deepEqual(checkPatch(patchOf("test/c8 ignore.test.js", ["+ok();"])), { ok: true });
});

test("checkPatch names the old path for a deleted file and survives a headerless patch", () => {
  const deleted = "diff --git a/test/gone.js b/test/gone.js\n--- a/test/gone.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-assert.ok(1);\n";
  assert.match(failureReason(checkPatch(deleted)), /test\/gone\.js/);
  assert.match(failureReason(checkPatch("@@ -1 +1 @@\n+it.only(1)\n")), /unknown file/);
});

const READING_PATTERNS: Array<[string, string]> = [
  ["readFileSync", "assert(fs.readFileSync('src/a.js', 'utf8').includes('x > 10'));"],
  ["readFile(", "const source = await fs.promises.readFile('src/a.js', 'utf8');"],
  ["createReadStream", "const stream = fs.createReadStream('src/a.js');"],
  ["child_process", 'const { execSync } = require("node:child_process");'],
];

test("checkPatch rejects reading files and starting processes in added lines only", () => {
  for (const [pattern, line] of READING_PATTERNS) {
    assert.deepEqual(checkPatch(patchOf("test/new.test.js", [`+${line}`])), {
      ok: false,
      gate: 2,
      reason: `forbidden pattern "${pattern}" added in test/new.test.js`,
    });
    assert.deepEqual(checkPatch(patchOf("test/new.test.js", [` ${line}`, "+ok();"])), { ok: true }, pattern);
    assert.deepEqual(checkPatch(patchOf("test/new.test.js", [`-${line.replace("assert", "check")}`])), { ok: true }, pattern);
  }
  const lookAlikes = ["+myreadFileSync();", "+myreadFile(1);", "+mycreateReadStream();", "+const my_child_process = 1;"];
  assert.deepEqual(checkPatch(patchOf("test/new.test.js", lookAlikes)), { ok: true });
});

// ---- applyMutant ----

test("applyMutant matches a real Stryker location (picomatch lib/scan.js:23)", () => {
  const line = "  return code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;";
  const source = `const a = 1;\n${"\n".repeat(21)}${line}\n}\n`;
  assert.equal(source.split("\n")[22], line);
  const m = { line: 23, column: 10, endLine: 23, endColumn: 69, mutatorName: "ConditionalExpression", replacement: "true" };
  const out = applyMutant(source, m);
  assert.equal(out.split("\n")[22], "  return true;");
  assert.equal(out.split("\n").length, source.split("\n").length);
});

test("applyMutant handles multi-line ranges", () => {
  const source = "if (a &&\n  b) {}\n";
  const m = { line: 1, column: 5, endLine: 2, endColumn: 4, mutatorName: "ConditionalExpression", replacement: "x" };
  assert.equal(applyMutant(source, m), "if (x) {}\n");
});

/** The mutant that replaces `expression`, on the one line of `source`, with `replacement`. */
function oneLineMutant(source: string, expression: string, mutatorName: string, replacement: string) {
  const column = source.indexOf(expression) + 1;
  return { line: 1, column, endLine: 1, endColumn: column + expression.length, mutatorName, replacement };
}

test("applyMutant brackets a LogicalOperator replacement, so it stays one unit", () => {
  const source = "if (prev && (a || b) && c) {}";
  const m = oneLineMutant(source, "prev && (a || b)", "LogicalOperator", "prev || a || b");
  assert.equal(applyMutant(source, m), "if ((prev || a || b) && c) {}");
});

test("applyMutant inserts an empty block and a case label as they are", () => {
  const block = "function f() { return 1; }";
  assert.equal(applyMutant(block, oneLineMutant(block, "{ return 1; }", "BlockStatement", "{}")), "function f() {}");
  const label = "switch (x) { case 1: return 2; }";
  const emptied = oneLineMutant(label, "case 1: return 2;", "ConditionalExpression", "case 1:");
  assert.equal(applyMutant(label, emptied), "switch (x) { case 1: }");
});

test("applyMutant throws on a missing end or an out-of-range position", () => {
  const base = { line: 1, column: 1, endLine: 1, endColumn: 2, mutatorName: "StringLiteral", replacement: "z" };
  assert.throws(() => applyMutant("abc\n", { ...base, endLine: null }), /no end position/);
  assert.throws(() => applyMutant("abc\n", { ...base, endColumn: null }), /no end position/);
  assert.throws(() => applyMutant("abc\n", { ...base, line: 9, endLine: 9 }), /outside the source/);
  assert.throws(() => applyMutant("abc\n", { ...base, endColumn: 40 }), /outside the source/);
  assert.throws(() => applyMutant("abc\n", { ...base, column: 0 }), /outside the source/);
  assert.throws(() => applyMutant("abc\n", { ...base, column: 3, endColumn: 2 }), /before its start/);
  assert.equal(applyMutant("abc", { ...base, column: 2, endColumn: 4, replacement: "" }), "a");
});

// ---- runGates ----

test("runGates: a killing test passes gates 1-5, is committed, and the mutant stays auditing", async () => {
  await withEnv(async (env) => {
    writeTest(env, "kill.test.js", KILLING_TEST);
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.equal(outcome.verdict, "gates-passed");
    assert.equal(statusOf(env), "auditing");
    const head = sh(env.wt.dir, ["rev-parse", "HEAD"]);
    assert.equal(outcome.verdict === "gates-passed" ? outcome.commit : "", head);
    assert.notEqual(head, env.commit);
    assert.equal(sh(env.repoDir, ["rev-parse", env.wt.branch]), head);
    assert.equal(sh(env.wt.dir, ["show", "--name-only", "--format=%s", "HEAD"]), `test: kill mutant ${env.mutant.key.slice(0, 8)} (EqualityOperator at src/a.js:1)\n\ntest/kill.test.js`);
    assert.equal(readSource(env), A_JS);
    assert.equal(fs.existsSync(markerOf(env)), false);
    assert.ok(logTypes(env).includes("audit.gates_passed"));
  });
});

test("runGates: a test that does not kill the mutant is rejected at gate 4 and the source is restored", async () => {
  await withEnv(async (env) => {
    writeTest(env, "same.test.js", SAME_AS_BASE_TEST);
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.equal(outcome.verdict, "rejected");
    const stored = env.deps.store.get(env.mutant.key);
    assert.equal(stored?.status, "rejected");
    assert.match(stored?.reason ?? "", /^gate 4: /);
    assert.equal(readSource(env), A_JS);
    assert.equal(fs.existsSync(markerOf(env)), false);
    assert.equal(sh(env.wt.dir, ["rev-parse", "HEAD"]), env.commit);
    assert.ok(logTypes(env).includes("audit.rejected"));
  });
});

// `p || a && c` is true for (true, false, false); `(p || a) && c`, like the original, is false.
const LOGICAL_TARGET: Target = {
  source: "module.exports = (p, a, c) => p && a && c;\n",
  baseTest: `const test = require("node:test");
const assert = require("node:assert");
const f = require("../src/a.js");
test("all true", () => {
  assert.strictEqual(f(true, true, true), true);
});
`,
  expression: "p && a",
  mutatorName: "LogicalOperator",
  replacement: "p || a",
};
const UNBRACKETED_ONLY_TEST = `const test = require("node:test");
const assert = require("node:assert");
const f = require("../src/a.js");
test("only p", () => {
  assert.strictEqual(f(true, false, false), false);
});
`;

test("runGates: gate 4 applies a LogicalOperator mutant in brackets, not as pasted text", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, "only-p.test.js", UNBRACKETED_ONLY_TEST);
      const outcome = await runGates(env.deps, env.mutant.key);
      assert.deepEqual(outcome, { verdict: "rejected", reason: "gate 4: the new test does not kill the mutant" });
      assert.equal(readSource(env), LOGICAL_TARGET.source);
    },
    {},
    LOGICAL_TARGET,
  );
});

test("runGates: a test that fails on the original code is rejected at gate 3 with output", async () => {
  await withEnv(async (env) => {
    writeTest(env, "bad.test.js", FAILING_TEST);
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.equal(outcome.verdict, "rejected");
    const reason = env.deps.store.get(env.mutant.key)?.reason ?? "";
    assert.match(reason, /^gate 3: suite fails on the original code/);
    assert.match(reason, /# fail 1/);
    assert.equal(statusOf(env), "rejected");
  });
});

test("runGates: the suite gets PATH but not SONAR_TOKEN", async () => {
  const previous = process.env.SONAR_TOKEN;
  process.env.SONAR_TOKEN = "dummy";
  // Exit 1, so that gate 3 reports the output.
  const script = "console.log('sonar=' + ('SONAR_TOKEN' in process.env) + ' path=' + ('PATH' in process.env)); process.exit(1)";
  try {
    await withEnv(
      async (env) => {
        writeTest(env, "kill.test.js", KILLING_TEST);
        await runGates(env.deps, env.mutant.key);
        assert.match(env.deps.store.get(env.mutant.key)?.reason ?? "", /sonar=false path=true/);
      },
      { testCommand: [process.execPath, "-e", script] },
    );
  } finally {
    if (previous === undefined) {
      delete process.env.SONAR_TOKEN;
    } else {
      process.env.SONAR_TOKEN = previous;
    }
  }
});

test("runGates: editing production code is rejected at gate 1 before any test runs", async () => {
  const sentinel = path.join(os.tmpdir(), `mn-aud-sentinel-${process.pid}-${Date.now()}`);
  const script = "require('node:fs').writeFileSync(process.argv[1], 'ran')";
  await withEnv(
    async (env) => {
      writeTest(env, "kill.test.js", KILLING_TEST);
      fs.appendFileSync(path.join(env.wt.dir, "src", "a.js"), "// sneaky\n");
      const outcome = await runGates(env.deps, env.mutant.key);
      assert.equal(outcome.verdict, "rejected");
      assert.match(env.deps.store.get(env.mutant.key)?.reason ?? "", /^gate 1: .*src\/a\.js/);
      assert.equal(fs.existsSync(sentinel), false);
    },
    { testCommand: [process.execPath, "-e", script, sentinel] },
  );
  fs.rmSync(sentinel, { force: true });
});

test("runGates: no test at all is rejected at gate 1", async () => {
  await withEnv(async (env) => {
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.deepEqual(outcome, { verdict: "rejected", reason: "gate 1: no test written" });
  });
});

test("runGates: .only in the new test is rejected at gate 2", async () => {
  await withEnv(async (env) => {
    writeTest(env, "only.test.js", ONLY_TEST);
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.equal(outcome.verdict, "rejected");
    assert.match(env.deps.store.get(env.mutant.key)?.reason ?? "", /^gate 2: .*\.only\(.*only\.test\.js/);
  });
});

test("runGates: a suite that hangs is rejected at gate 3 on timeout and its process is killed", async () => {
  const pidFile = path.join(os.tmpdir(), `mn-aud-pid-${process.pid}-${Date.now()}`);
  const script = "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)";
  await withEnv(
    async (env) => {
      writeTest(env, "kill.test.js", KILLING_TEST);
      const outcome = await runGates(env.deps, env.mutant.key);
      assert.equal(outcome.verdict, "rejected");
      assert.match(env.deps.store.get(env.mutant.key)?.reason ?? "", /^gate 3: .*timed out/);
      const pid = Number(fs.readFileSync(pidFile, "utf8"));
      assert.ok(pid > 0);
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      assert.throws(() => process.kill(-pid, 0), { code: "ESRCH" });
    },
    { testCommand: [process.execPath, "-e", script, pidFile], testTimeoutMs: 1000 },
  );
  fs.rmSync(pidFile, { force: true });
});

test("runGates: a suite command that does not exist is rejected at gate 3", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, "kill.test.js", KILLING_TEST);
      const outcome = await runGates(env.deps, env.mutant.key);
      assert.equal(outcome.verdict, "rejected");
      const reason = env.deps.store.get(env.mutant.key)?.reason ?? "";
      assert.match(reason, /^gate 3: /);
      assert.match(reason, /ENOENT/);
    },
    { testCommand: ["/nonexistent/mn-suite"] },
  );
});

test("runGates: a mutant that makes the suite hang counts as killed", async () => {
  const script = "if (require('node:fs').readFileSync('src/a.js', 'utf8').includes('>=')) setInterval(() => {}, 1000)";
  await withEnv(
    async (env) => {
      writeTest(env, "kill.test.js", KILLING_TEST);
      const outcome = await runGates(env.deps, env.mutant.key);
      assert.equal(outcome.verdict, "gates-passed");
      assert.equal(readSource(env), A_JS);
    },
    { testCommand: [process.execPath, "-e", script], testTimeoutMs: 1500 },
  );
});

test("runGates: crash recovery restores a mutated source left by a killed run", async () => {
  await withEnv(async (env) => {
    const mutated = applyMutant(A_JS, env.mutant);
    assert.notEqual(mutated, A_JS);
    // State a SIGKILL during gate 4 would leave: mutant applied, marker present.
    fs.writeFileSync(path.join(env.wt.dir, "src", "a.js"), mutated);
    fs.writeFileSync(markerOf(env), "src/a.js\n");
    writeTest(env, "kill.test.js", KILLING_TEST);
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.equal(outcome.verdict, "gates-passed");
    assert.equal(readSource(env), A_JS);
    assert.equal(fs.existsSync(markerOf(env)), false);
    assert.equal(sh(env.wt.dir, ["show", "--name-only", "--format=", "HEAD"]), "test/kill.test.js");
  });
});

test("runGates: a mutant that is not auditing is skipped without side effects", async () => {
  await withEnv(async (env) => {
    env.deps.store.transition(env.mutant.key, "rejected", { reason: "earlier" });
    const outcome = await runGates(env.deps, env.mutant.key);
    assert.deepEqual(outcome, { verdict: "skipped", status: "rejected" });
    assert.equal(env.deps.store.history(env.mutant.key).at(-1)?.reason, "earlier");
    assert.equal(logTypes(env).length, 0);
  });
});

test("runGates: a gate 4 failure is sent back twice and rejected the third time", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, "same.test.js", SAME_AS_BASE_TEST);
      const { key } = env.mutant;
      for (const round of [1, 2]) {
        const outcome = await runGates(env.deps, key);
        assert.equal(outcome.verdict, "sent-back");
        assert.match((outcome as { reason: string }).reason, /^gate 4: /);
        assert.equal(statusOf(env), "hunting");
        assert.equal(env.deps.store.sendBacks(key), round);
        env.deps.store.transition(key, "auditing");
      }
      assert.equal((await runGates(env.deps, key)).verdict, "rejected");
      assert.equal(statusOf(env), "rejected");
      assert.deepEqual(
        logTypes(env).filter((t) => t === "audit.sent_back" || t === "audit.rejected"),
        ["audit.sent_back", "audit.sent_back", "audit.rejected"],
      );
    },
    { maxSendBacks: undefined }, // the default
  );
});

// ---- gates 1 and 2 again, after the tests ran ----

/** A suite that runs `write` (with `fs` in scope), then fails only when the mutant is applied. */
function writingSuite(write: string): string[] {
  const script = `const fs = require('node:fs'); ${write}; process.exit(fs.readFileSync('src/a.js', 'utf8').includes('>=') ? 1 : 0)`;
  return [process.execPath, "-e", script];
}

const WRITTEN_DURING_TESTS: Array<[string, string, string]> = [
  [
    "a file outside the test dir",
    "fs.writeFileSync('src/extra.js', 'x')",
    "gate 1: after the tests ran: changed file outside the test dirs: src/extra.js",
  ],
  [
    ".skip( added to the new test",
    "fs.appendFileSync('test/kill.test.js', '// it.skip(')",
    'gate 2: after the tests ran: forbidden pattern ".skip(" added in test/kill.test.js',
  ],
];

for (const [name, write, reason] of WRITTEN_DURING_TESTS) {
  test(`runGates: ${name}, written while the tests ran, is not committed`, async () => {
    await withEnv(
      async (env) => {
        writeTest(env, "kill.test.js", KILLING_TEST);
        const outcome = await runGates(env.deps, env.mutant.key);
        assert.deepEqual(outcome, { verdict: "rejected", reason });
        assert.equal(statusOf(env), "rejected");
        assert.equal(sh(env.repoDir, ["rev-parse", env.wt.branch]), env.commit);
        assert.equal(logTypes(env).includes("audit.gates_passed"), false);
      },
      { testCommand: writingSuite(write) },
    );
  });
}

// ---- gate 1 with ownFile ----

test("checkOwnFile wants only new files named after the mutant", () => {
  const key = "0123abcd".padEnd(64, "f");
  assert.deepEqual(checkOwnFile(["test/x-0123abcd.test.js"], [], key), { ok: true });
  assert.deepEqual(checkOwnFile(["test/base.test.js"], ["test/base.test.js"], key), {
    ok: false,
    gate: 1,
    reason: "put the test in its own new file, do not change an existing one: test/base.test.js",
  });
  assert.deepEqual(checkOwnFile(["test/0123abcd/new.test.js"], [], key), {
    ok: false,
    gate: 1,
    reason: "the test file's name must contain 0123abcd: test/0123abcd/new.test.js",
  });
});

test("runGates with ownFile: a new file with the key in its name passes", async () => {
  await withEnv(
    async (env) => {
      writeTest(env, `k-${env.mutant.key.slice(0, 8)}.test.js`, KILLING_TEST);
      assert.equal((await runGates(env.deps, env.mutant.key)).verdict, "gates-passed");
    },
    { ownFile: true },
  );
});

const NOT_OWN: Array<[string, (env: Env, key8: string) => void, RegExp]> = [
  ["a new file without the key", (env) => writeTest(env, "new.test.js", KILLING_TEST), /name must contain [0-9a-f]{8}: test\/new\.test\.js/],
  ["a changed existing file", (env) => writeTest(env, "base.test.js", KILLING_TEST), /change an existing one: test\/base\.test\.js/],
  [
    "a renamed existing file",
    (env, key8) => fs.renameSync(path.join(env.wt.dir, "test", "base.test.js"), path.join(env.wt.dir, "test", `${key8}.test.js`)),
    /change an existing one: test\/base\.test\.js/,
  ],
];

for (const [name, change, reason] of NOT_OWN) {
  test(`runGates with ownFile: ${name} fails gate 1`, async () => {
    await withEnv(
      async (env) => {
        change(env, env.mutant.key.slice(0, 8));
        const outcome = await runGates(env.deps, env.mutant.key);
        assert.equal(outcome.verdict, "rejected");
        assert.match((outcome as { reason: string }).reason, /^gate 1: /);
        assert.match((outcome as { reason: string }).reason, reason);
      },
      { ownFile: true },
    );
  });
}

test("runGates: an unknown mutant key throws", async () => {
  await withEnv(async (env) => {
    await assert.rejects(runGates(env.deps, "cd".repeat(32)), /unknown mutant/);
  });
});
