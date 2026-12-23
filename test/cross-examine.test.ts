import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { main } from "../bin/cross-examine.ts";
import { BASH_PLACES, findBash } from "../src/cross/judge.ts";
import { openRunLog } from "../src/log/runlog.ts";

const CLI = path.join(import.meta.dirname, "..", "bin", "cross-examine.ts");

if (findBash() === undefined) {
  throw new Error("these tests need bash 5 or newer");
}

/** A small picomatch with a planted bug: a lone star also matches a leading dot. */
const INDEX_JS = String.raw`"use strict";
const picomatch = () => {};
picomatch.isMatch = function (input, pattern, options) {
  if (typeof input !== "string") throw new TypeError("Expected input to be a string");
  if (pattern === "*") return true;
  if (pattern === "*.js") return input.endsWith(".js");
  if (pattern === "+(\\*|\\*\\*)") return options?.maxExtglobRecursion === false;
  if (pattern === "!(a)") {
    if (options?.maxExtglobRecursion === false) throw new Error("no unguarded answer");
    return input !== "a";
  }
  return input === pattern;
};
module.exports = picomatch;
`;

/** Just enough of mocha: --require with root hooks, describe, it. */
const MOCHA_JS = `"use strict";
const path = require("node:path");
const args = process.argv.slice(2);
const requires = [];
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--reporter") i++;
  else if (args[i] === "--require") requires.push(args[++i]);
  else files.push(path.resolve(args[i]));
}
const hooks = requires.map((r) => require(r).mochaHooks).filter(Boolean);
const tests = [];
let file;
global.describe = (name, fn) => fn();
global.it = (name, fn) => tests.push({ name, fn, file });
for (file of files) require(file);
for (const t of tests) {
  for (const h of hooks) h.beforeEach?.call({ currentTest: { file: t.file } });
  try {
    t.fn();
  } catch (err) {
    console.log("failing: " + t.name + ": " + err.message);
    process.exitCode = 1;
  }
  for (const h of hooks) h.afterEach?.call({});
}
`;

function testFile(...calls: string[]): string {
  return `"use strict";
const assert = require("node:assert");
const pm = require("..");
describe("mutant", () => {
  it("holds", () => {
    ${calls.join("\n    ")}
  });
});
`;
}

/** A call that must give this answer on the original code. */
function expect(answer: boolean, input: string, pattern: string, options?: string): string {
  const rest = options === undefined ? "" : `, ${options}`;
  return `assert.strictEqual(pm.isMatch(${JSON.stringify(input)}, ${JSON.stringify(pattern)}${rest}), ${answer});`;
}

const key = (letter: string): string => letter.repeat(64);

interface Fixture {
  dir: string;
  target: string;
  runs: string;
  events: string;
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** A target with one test file per letter, and a log that accepted `keys`. */
function fixture(dir: string, tests: Record<string, string>, keys: string[]): Fixture {
  const target = path.join(dir, "target");
  write(path.join(target, "index.js"), INDEX_JS);
  write(path.join(target, "node_modules", "mocha", "bin", "mocha.js"), MOCHA_JS);
  fs.mkdirSync(path.join(target, "test"), { recursive: true });
  for (const [letter, content] of Object.entries(tests)) {
    write(path.join(target, "test", `mutant-${letter.repeat(8)}.js`), content);
  }
  const runs = path.join(dir, "runs");
  const log = openRunLog(runs);
  log.append("auditor", "audit.sent_back", "not accepted", { key: key("9") });
  for (const accepted of keys) {
    log.append("auditor", "audit.accepted", "accepted", { key: accepted });
  }
  log.close();
  return { dir, target, runs, events: path.join(runs, "events.jsonl") };
}

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-cross-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function capture(...call: Parameters<typeof main>): Promise<{ code: number; out: string; err: string }> {
  const { log, error } = console;
  const out: string[] = [];
  const err: string[] = [];
  console.log = (...args: unknown[]) => void out.push(args.join(" "));
  console.error = (...args: unknown[]) => void err.push(args.join(" "));
  try {
    const code = await main(...call);
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

function envFor(f: Fixture): NodeJS.ProcessEnv {
  return { ...process.env, TARGET_DIR: f.target, NIGHT_RUNS_DIR: f.runs };
}

/** Every file under `dir` with its content. */
function snapshot(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => `${file}\n${fs.readFileSync(file, "utf8")}`);
}

function answerDirs(): string[] {
  return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("cross-answers-"));
}

const TESTS = {
  a: testFile(expect(true, "a.js", "*.js"), expect(false, "a.md", "*.js"), "assert.throws(() => pm.isMatch(1, '*'));"),
  b: testFile(expect(true, ".hidden", "*"), expect(true, "a.js", "*.js")),
  c: testFile(expect(false, "*", "+(\\*|\\*\\*)")),
  d: testFile(expect(true, "[a]", "[a]", "{ capture: true }")),
  e: testFile(
    expect(false, "a", "{a,b}"),
    expect(true, "x", "*", "{ onMatch: () => {} }"),
    expect(true, "b", "!(a)"),
  ),
  f: testFile("assert.ok(pm);"),
};

test("the command tells confirmed, known rule, may lock in a bug and not checkable apart", () =>
  withDir(async (dir) => {
    // A call outside any test belongs to no test file.
    const outside = `require("..").isMatch(".outside", "*");\n`;
    const keys = [..."abcdef", "0", "1"].map(key);
    const f = fixture(dir, { ...TESTS, a: TESTS.a + outside }, [...keys, keys[0]]);
    write(path.join(f.target, "test", "one-11111111.js"), "");
    write(path.join(f.target, "test", "two-11111111.js"), "");
    const before = snapshot(dir);
    const leftovers = answerDirs();

    const { code, out, err } = await capture([], envFor(f));

    assert.equal(err, "");
    assert.equal(code, 0);
    const lines = out.split("\n");
    assert.match(lines[0], /^bash \d+\./);
    for (const line of [
      "accepted tests: 8",
      "isMatch calls recorded: 10",
      "confirmed (bash gives the same answer to every question we could ask): 2",
      "differs by a known rule: 2",
      "may lock in a bug: 1",
      "not checkable: 1",
      "missing test file: 2",
      `  "${key("0")}": 0 files in test/ match its first 8 characters`,
      `  "${key("1")}": 2 files in test/ match its first 8 characters`,
      "may lock in a bug: mutant-bbbbbbbb.js",
      '  input ".hidden" pattern "*" options null',
      "may lock in a bug: (outside a test)",
      "differs by a known rule: mutant-cccccccc.js",
      "differs by a known rule: mutant-dddddddd.js",
      '  input "[a]" pattern "[a]" options {"capture":true}',
      '  1  the option "onMatch" changes how picomatch matches',
      "  1  the pattern has a brace list or range, which bash does not expand from a variable",
      "tests that never call isMatch: 1",
    ]) {
      assert.ok(out.includes(line), `missing line: ${line}\n${out}`);
    }
    assert.ok(out.includes("  picomatch: true, bash: false, rule: none known"));
    assert.ok(out.includes("  picomatch: false, bash: true, rule: picomatch takes risky repeated extglobs"));
    assert.match(lines[lines.length - 1], /nothing is rejected because of it\.$/);
    assert.deepEqual(snapshot(dir), before);
    assert.deepEqual(answerDirs(), leftovers);
  }));

test("tests that do not pass end the command with their output", () =>
  withDir(async (dir) => {
    const f = fixture(dir, { a: testFile(expect(false, "a.js", "*.js")) }, [key("a")]);
    const { code, out, err } = await capture([], envFor(f));
    assert.equal(code, 1);
    assert.equal(out, "");
    assert.match(err, /^the tests did not pass \(exit 1\)\n/);
    assert.match(err, /failing: holds/);
  }));

test("with no test file at all mocha is not run and the keys are listed", () =>
  withDir(async (dir) => {
    const f = fixture(dir, {}, [key("a"), ""]);
    write(path.join(f.target, "node_modules", "mocha", "bin", "mocha.js"), "process.exit(9);\n");
    const { code, out } = await capture([], envFor(f));
    assert.equal(code, 0);
    assert.ok(out.includes("accepted tests: 2"));
    assert.ok(out.includes("isMatch calls recorded: 0"));
    assert.ok(out.includes("missing test file: 2"));
  }));

test("a broken log is refused", () =>
  withDir(async (dir) => {
    const f = fixture(dir, TESTS, [key("a")]);
    fs.writeFileSync(f.events, fs.readFileSync(f.events, "utf8").replace("not accepted", "edited"));
    const { code, out, err } = await capture([], envFor(f));
    assert.equal(code, 1);
    assert.equal(out, "");
    assert.equal(err, "the log is BROKEN at line 1: hash mismatch");
  }));

test("any argument is refused with the usage", () =>
  withDir(async (dir) => {
    const f = fixture(dir, {}, []);
    for (const argv of [["--events", f.events], ["--target", f.target], ["--bash", "/bin/bash"], ["positional"]]) {
      const { code, out, err } = await capture(argv, envFor(f));
      assert.equal(code, 2, argv.join(" "));
      assert.equal(out, "");
      assert.match(err, /^usage: TARGET_DIR=/);
    }
  }));

test("bad settings return 2 with a message", () =>
  withDir(async (dir) => {
    const f = fixture(dir, {}, []);
    const good = envFor(f);
    const dirLog = path.join(dir, "dir-log");
    fs.mkdirSync(path.join(dirLog, "events.jsonl"), { recursive: true });
    const cases: Array<[NodeJS.ProcessEnv, RegExp]> = [
      [{ TARGET_DIR: undefined }, /^TARGET_DIR is required$/],
      [{ TARGET_DIR: "  " }, /^TARGET_DIR is required$/],
      [{ TARGET_DIR: path.relative(process.cwd(), f.target) }, /^TARGET_DIR must be an absolute path$/],
      [{ TARGET_DIR: path.join(dir, "missing") }, /^TARGET_DIR must be an existing directory$/],
      [{ TARGET_DIR: f.events }, /^TARGET_DIR must be an existing directory$/],
      [{ TARGET_DIR: path.join(f.events, "below-a-file") }, /^TARGET_DIR must be an existing directory$/],
      [{ TARGET_DIR: dir }, /^the target has no index\.js/],
      [{ NIGHT_RUNS_DIR: path.join(dir, "missing") }, /^no log at/],
      [{ NIGHT_RUNS_DIR: dirLog }, /^no log at/],
      [{ NIGHT_RUNS_DIR: f.events }, /^no log at/],
    ];
    for (const [over, message] of cases) {
      const { code, out, err } = await capture([], { ...good, ...over });
      assert.equal(code, 2, JSON.stringify(over));
      assert.equal(out, "");
      assert.match(err, message);
    }
    fs.rmSync(path.join(f.target, "node_modules"), { recursive: true });
    assert.match((await capture([], good)).err, /the target has no node_modules\/mocha\/bin\/mocha\.js/);
  }));

test("without a bash 5 it says where it looked", () =>
  withDir(async (dir) => {
    const f = fixture(dir, {}, []);
    const { code, out, err } = await capture([], envFor(f), undefined);
    assert.equal(code, 2);
    assert.equal(out, "");
    assert.equal(err, `no bash 5 or newer found, looked at: ${BASH_PLACES.join(", ")}`);
  }));

test("the recorder refuses to load without its two variables", () => {
  const env = { ...process.env };
  delete env.CROSS_TARGET;
  delete env.CROSS_ANSWERS;
  const recorder = path.join(import.meta.dirname, "..", "src", "cross", "recorder.ts");
  const result = spawnSync(process.execPath, [recorder], { env, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CROSS_TARGET and CROSS_ANSWERS must be set/);
});

test("run as a program it sets the exit code", () => {
  const result = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^usage:/);
});

test("run as a program it reads the log in runs/ when NIGHT_RUNS_DIR is not set", () =>
  withDir(async (dir) => {
    const f = fixture(dir, { a: testFile(expect(true, "a.js", "*.js")) }, [key("a")]);
    const env = envFor(f);
    delete env.NIGHT_RUNS_DIR;
    const result = spawnSync(process.execPath, [CLI], { cwd: dir, env, encoding: "utf8" });
    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^accepted tests: 1$/m);
  }));
