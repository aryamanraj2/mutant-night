import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cutRange, main } from "../bin/report.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant, MutantInput } from "../src/store/db.ts";

const NIGHT_SHIFT = path.join(import.meta.dirname, "..", "bin", "night-shift.ts");

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-report-bin-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function capture(fn: () => Promise<number>): Promise<{ code: number; out: string[]; err: string[] }> {
  const log = console.log;
  const error = console.error;
  const out: string[] = [];
  const err: string[] = [];
  console.log = (...args: unknown[]) => {
    out.push(args.join(" "));
  };
  console.error = (...args: unknown[]) => {
    err.push(args.join(" "));
  };
  try {
    const code = await fn();
    return { code, out, err };
  } finally {
    console.log = log;
    console.error = error;
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: { ...process.env, ...GIT_IDENTITY },
    encoding: "utf8",
  }).trim();
}

function targetRepo(dir: string, source: string): string {
  const repo = path.join(dir, "target");
  fs.mkdirSync(path.join(repo, "lib"), { recursive: true });
  git(repo, ["init", "-q"]);
  fs.writeFileSync(path.join(repo, "lib", "a.js"), source);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  return git(repo, ["rev-parse", "HEAD"]);
}

function surviving(runsDir: string, input: MutantInput): void {
  const store = openStore(path.join(runsDir, "state.db"));
  try {
    const { key } = store.enqueue(input);
    store.transition(key, "tested");
    store.transition(key, "survived");
  } finally {
    store.close();
  }
}

function mutantAt(over: Partial<MutantInput>): Mutant {
  const store = openStore(":memory:");
  try {
    return store.enqueue({
      repo: "r",
      commit: "c",
      file: "f.js",
      line: 1,
      column: 1,
      mutatorName: "M",
      replacement: "x",
      ...over,
    });
  } finally {
    store.close();
  }
}

test("main reports a fake night: html written atomically, summary printed", () =>
  withDir(async (dir) => {
    execFileSync(process.execPath, [NIGHT_SHIFT, "--seed-fake", "5"], {
      env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" },
      stdio: "ignore",
    });
    const { code, out, err } = await capture(() => main([], { NIGHT_RUNS_DIR: dir }));
    assert.equal(code, 0);
    assert.deepEqual(err, []);
    const file = path.join(dir, "morning-report.html");
    const html = fs.readFileSync(file, "utf8");
    assert.ok(html.includes("<b>5</b>killed by new tests"));
    assert.ok(html.includes("Run log verified:"));
    assert.ok(!html.includes("<script"));
    assert.deepEqual(
      fs.readdirSync(dir).filter((name) => name.endsWith(".tmp")),
      [],
    );
    assert.equal(out.length, 2);
    assert.ok(out[0].includes("Killed by new tests: 5"));
    assert.equal(out[1], `open ${file}`);
    // Running it again replaces the report and still leaves no temp file.
    assert.equal((await capture(() => main([], { NIGHT_RUNS_DIR: dir }))).code, 0);
    assert.deepEqual(
      fs.readdirSync(dir).filter((name) => name.endsWith(".tmp")),
      [],
    );
  }));

test("main returns 2 when there is no state.db", () =>
  withDir(async (dir) => {
    const { code, out, err } = await capture(() => main([], { NIGHT_RUNS_DIR: dir }));
    assert.equal(code, 2);
    assert.deepEqual(out, []);
    assert.deepEqual(err, [`no state.db in ${dir}`]);
    assert.ok(!fs.existsSync(path.join(dir, "morning-report.html")));
  }));

test("TARGET_DIR makes the sentence quote the original code", () =>
  withDir(async (dir) => {
    const source = "'use strict';\nconst ok = first && second;\n";
    const commit = targetRepo(dir, source);
    const runsDir = path.join(dir, "runs");
    fs.mkdirSync(runsDir);
    surviving(runsDir, {
      repo: "me/target",
      commit,
      file: "lib/a.js",
      line: 2,
      column: 12,
      endLine: 2,
      endColumn: 27,
      mutatorName: "LogicalOperator",
      replacement: "first || second",
    });
    const { code, out } = await capture(() =>
      main([], { NIGHT_RUNS_DIR: runsDir, TARGET_DIR: path.join(dir, "target") }),
    );
    assert.equal(code, 0);
    assert.ok(out[0].startsWith("If anyone replaced `first && second` on line 2 of lib/a.js with `first || second`"));
    assert.ok(fs.readFileSync(path.join(runsDir, "morning-report.html"), "utf8").includes("first &amp;&amp; second"));
  }));

test("a TARGET_DIR that cannot show the file falls back to the mutator wording", () =>
  withDir(async (dir) => {
    const runsDir = path.join(dir, "runs");
    fs.mkdirSync(runsDir);
    surviving(runsDir, {
      repo: "me/target",
      commit: "0".repeat(40),
      file: "lib/a.js",
      line: 2,
      column: 12,
      endLine: 2,
      endColumn: 26,
      mutatorName: "LogicalOperator",
      replacement: "x",
    });
    for (const targetDir of [path.join(dir, "missing"), ""]) {
      const { code, out } = await capture(() => main([], { NIGHT_RUNS_DIR: runsDir, TARGET_DIR: targetDir }));
      assert.equal(code, 0);
      assert.ok(out[0].startsWith("If anyone changed line 2 of lib/a.js (LogicalOperator → `x`)"));
    }
  }));

test("cutRange cuts single-line and multi-line ranges and refuses bad ones", () => {
  const text = "const a = 1;\nconst b = foo(\n  bar,\n  baz,\n);\n";
  assert.equal(cutRange(text, mutantAt({ line: 1, column: 7, endLine: 1, endColumn: 8 })), "a");
  assert.equal(cutRange(text, mutantAt({ line: 2, column: 11, endLine: 5, endColumn: 2 })), "foo( bar, baz, )");
  assert.equal(cutRange(text, mutantAt({ line: 1, column: 7 })), undefined);
  assert.equal(cutRange(text, mutantAt({ line: 0, column: 1, endLine: 1, endColumn: 2 })), undefined);
  assert.equal(cutRange(text, mutantAt({ line: 3, column: 1, endLine: 2, endColumn: 2 })), undefined);
  assert.equal(cutRange(text, mutantAt({ line: 1, column: 1, endLine: 99, endColumn: 2 })), undefined);
  assert.equal(cutRange(text, mutantAt({ line: 1, column: 5, endLine: 1, endColumn: 5 })), undefined);
});
