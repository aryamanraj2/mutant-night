import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { realAgents, realConfigFromEnv } from "../src/agents/real.ts";
import type { RealConfig } from "../src/agents/real.ts";
import { branchFor } from "../src/git/worktree.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

const TOKEN = "sq-test-token";
const REQUIRED = [
  "TARGET_DIR",
  "TARGET_REPO",
  "TARGET_FILE",
  "TARGET_TEST_COMMAND",
  "TARGET_BASE_BRANCH",
  "TARGET_SONAR_PROJECT_KEY",
  "SONAR_TOKEN",
];

function withDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-real-")));
  return Promise.resolve(fn(dir)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function baseEnv(dir: string): NodeJS.ProcessEnv {
  return {
    TARGET_DIR: dir,
    TARGET_REPO: "aryamanraj2/picomatch",
    TARGET_FILE: "lib/scan.js",
    TARGET_TEST_COMMAND: "npx mocha --reporter dot",
    TARGET_BASE_BRANCH: "master",
    TARGET_SONAR_PROJECT_KEY: "aryamanraj2_picomatch",
    SONAR_TOKEN: TOKEN,
  };
}

function expectErrors(env: NodeJS.ProcessEnv): string[] {
  const result = realConfigFromEnv(env, "/runs");
  assert.equal(result.ok, false);
  return result.ok ? [] : result.errors;
}

test("realConfigFromEnv: happy path with defaults", () =>
  withDir((dir) => {
    const result = realConfigFromEnv(baseEnv(dir), "/runs");
    assert.equal(result.ok, true);
    assert.ok(result.ok);
    assert.deepEqual(result.config, {
      targetDir: dir,
      repo: "aryamanraj2/picomatch",
      file: "lib/scan.js",
      testCommand: ["npx", "mocha", "--reporter", "dot"],
      strykerCommand: undefined,
      runsDir: "/runs",
      worktreesDir: path.join("/runs", "worktrees"),
      tirion: ["tirion"],
      providerProfile: undefined,
      baseModel: undefined,
      tirionTimeoutSec: 600,
      maxAttempts: 3,
      maxSendBacks: 2,
      testTimeoutMs: 300000,
      baseBranch: "master",
      sonarProjectKey: "aryamanraj2_picomatch",
      sonarToken: TOKEN,
      sonarUrl: undefined,
      gh: ["gh"],
      pollIntervalMs: 20000,
      pollTimeoutMs: 900000,
      autoMerge: false,
      coach: false,
    });
  }));

test("realConfigFromEnv: relative runs and worktrees directories come back absolute", () =>
  withDir((dir) => {
    const given = realConfigFromEnv({ ...baseEnv(dir), NIGHT_WORKTREES_DIR: "trees" }, "runs");
    assert.ok(given.ok);
    assert.equal(given.config.runsDir, path.resolve("runs"));
    assert.equal(given.config.worktreesDir, path.resolve("trees"));
    const defaulted = realConfigFromEnv(baseEnv(dir), "runs");
    assert.ok(defaulted.ok);
    assert.equal(defaulted.config.worktreesDir, path.resolve("runs", "worktrees"));
  }));

test("realConfigFromEnv: every optional var is read", () =>
  withDir((dir) => {
    const result = realConfigFromEnv(
      {
        ...baseEnv(dir),
        STRYKER_COMMAND: "node  stryker.js   run",
        NIGHT_WORKTREES_DIR: "/wt",
        TIRION_COMMAND: " node fake-tirion.ts ",
        TIRION_PROVIDER_PROFILE: "claude-plan",
        TIRION_BASE_MODEL: "claude-sonnet-5-5",
        TIRION_TIMEOUT_SEC: "30",
        HUNT_MAX_ATTEMPTS: "5",
        AUDIT_TEST_TIMEOUT_MS: "1000",
        SONAR_URL: "http://127.0.0.1:9000",
        GH_COMMAND: "  node   fake-gh.ts ",
        GATE6_POLL_INTERVAL_MS: "100",
        GATE6_TIMEOUT_MS: "5000",
      },
      "/runs",
    );
    assert.ok(result.ok);
    assert.deepEqual(result.config.strykerCommand, ["node", "stryker.js", "run"]);
    assert.equal(result.config.worktreesDir, "/wt");
    assert.deepEqual(result.config.tirion, ["node", "fake-tirion.ts"]);
    assert.equal(result.config.providerProfile, "claude-plan");
    assert.equal(result.config.baseModel, "claude-sonnet-5-5");
    assert.equal(result.config.tirionTimeoutSec, 30);
    assert.equal(result.config.maxAttempts, 5);
    assert.equal(result.config.testTimeoutMs, 1000);
    assert.equal(result.config.sonarUrl, "http://127.0.0.1:9000");
    assert.deepEqual(result.config.gh, ["node", "fake-gh.ts"]);
    assert.equal(result.config.pollIntervalMs, 100);
    assert.equal(result.config.pollTimeoutMs, 5000);
  }));

test("realConfigFromEnv: each required var is reported by name", () =>
  withDir((dir) => {
    for (const name of REQUIRED) {
      const env = baseEnv(dir);
      delete env[name];
      const errors = expectErrors(env);
      assert.equal(errors.length, 1, name);
      assert.ok(errors[0].startsWith(name), errors[0]);
    }
    const none = expectErrors({});
    assert.equal(none.length, REQUIRED.length);
    assert.equal(expectErrors({ ...baseEnv(dir), TARGET_FILE: "   " }).length, 1);
  }));

test("realConfigFromEnv: TARGET_DIR must be absolute and an existing directory", () =>
  withDir((dir) => {
    const relative = expectErrors({ ...baseEnv(dir), TARGET_DIR: "relative/dir" });
    assert.deepEqual(relative, ["TARGET_DIR must be an absolute path"]);
    const missing = expectErrors({ ...baseEnv(dir), TARGET_DIR: path.join(dir, "nope") });
    assert.deepEqual(missing, ["TARGET_DIR must be an existing directory"]);
    const file = path.join(dir, "file.txt");
    fs.writeFileSync(file, "x");
    assert.deepEqual(expectErrors({ ...baseEnv(dir), TARGET_DIR: file }), ["TARGET_DIR must be an existing directory"]);
  }));

test("realConfigFromEnv: TARGET_REPO must be owner/name", () =>
  withDir((dir) => {
    for (const repo of ["picomatch", "a/b/c", "a b/c"]) {
      const errors = expectErrors({ ...baseEnv(dir), TARGET_REPO: repo });
      assert.equal(errors.length, 1, repo);
      assert.ok(errors[0].startsWith("TARGET_REPO"), errors[0]);
    }
  }));

test("realConfigFromEnv: numbers must be positive integers", () =>
  withDir((dir) => {
    const names = [
      "TIRION_TIMEOUT_SEC",
      "HUNT_MAX_ATTEMPTS",
      "AUDIT_TEST_TIMEOUT_MS",
      "GATE6_POLL_INTERVAL_MS",
      "GATE6_TIMEOUT_MS",
    ];
    for (const name of names) {
      for (const bad of ["abc", "0", "-3", "1.5", "1e3", "99999999999999999999"]) {
        const errors = expectErrors({ ...baseEnv(dir), [name]: bad });
        assert.equal(errors.length, 1, `${name}=${bad}`);
        assert.ok(errors[0].startsWith(name), errors[0]);
      }
    }
  }));

test("realConfigFromEnv: a missing SONAR_TOKEN is reported without anything else", () =>
  withDir((dir) => {
    const env = baseEnv(dir);
    delete env.SONAR_TOKEN;
    assert.deepEqual(expectErrors(env), ["SONAR_TOKEN is required"]);
    assert.deepEqual(expectErrors({ ...env, SONAR_TOKEN: "   " }), ["SONAR_TOKEN is required"]);
  }));

test("realConfigFromEnv: no error message contains the token value", () =>
  withDir((dir) => {
    const broken = [
      { TARGET_REPO: "nope" },
      { GATE6_TIMEOUT_MS: "abc" },
      { GATE6_POLL_INTERVAL_MS: "0" },
      { TARGET_BASE_BRANCH: "" },
      { TARGET_DIR: "relative/dir" },
    ];
    for (const extra of broken) {
      const errors = expectErrors({ ...baseEnv(dir), ...extra });
      assert.ok(errors.every((e) => !e.includes(TOKEN)), errors.join("\n"));
    }
  }));

test("realConfigFromEnv: HUNT_MAX_SEND_BACKS is an integer from 0 to 5", () =>
  withDir((dir) => {
    for (const good of ["0", "5"]) {
      const result = realConfigFromEnv({ ...baseEnv(dir), HUNT_MAX_SEND_BACKS: good }, "/runs");
      assert.ok(result.ok);
      assert.equal(result.config.maxSendBacks, Number(good));
    }
    for (const bad of ["6", "-1", "1.5", "abc"]) {
      const errors = expectErrors({ ...baseEnv(dir), HUNT_MAX_SEND_BACKS: bad });
      assert.equal(errors.length, 1, bad);
      assert.ok(errors[0].startsWith("HUNT_MAX_SEND_BACKS"), errors[0]);
    }
  }));

test("realConfigFromEnv: AUTO_MERGE is on only for 1", () =>
  withDir((dir) => {
    for (const [value, expected] of [["1", true], [" 1 ", true], ["0", false], ["", false]] as const) {
      const result = realConfigFromEnv({ ...baseEnv(dir), AUTO_MERGE: value }, "/runs");
      assert.ok(result.ok, value);
      assert.equal(result.config.autoMerge, expected, value);
    }
    for (const value of ["true", "yes", "2"]) {
      assert.deepEqual(expectErrors({ ...baseEnv(dir), AUTO_MERGE: value }), [`AUTO_MERGE must be 1 or 0, got "${value}"`]);
    }
  }));

test("realConfigFromEnv: COACH is on only for 1", () =>
  withDir((dir) => {
    for (const [value, expected] of [["1", true], ["0", false], ["", false]] as const) {
      const result = realConfigFromEnv({ ...baseEnv(dir), COACH: value }, "/runs");
      assert.ok(result.ok, value);
      assert.equal(result.config.coach, expected, value);
    }
    assert.deepEqual(expectErrors({ ...baseEnv(dir), COACH: "true" }), ['COACH must be 1 or 0, got "true"']);
  }));

test("realAgents adds the Coach only when COACH is on", () =>
  withDir(async (dir) => {
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    const target = path.join(dir, "target");
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: target, encoding: "utf8" }).trim();
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, "a.js"), "const a = 1;\n");
      git("init", "-q", "-b", "main");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
      // One runs directory each: a process may hold only one Tirion supervisor per directory.
      const off = realConfigFromEnv(baseEnv(dir), path.join(dir, "off"));
      const on = realConfigFromEnv({ ...baseEnv(dir), TARGET_DIR: target, COACH: "1" }, path.join(dir, "on"));
      assert.ok(off.ok && on.ok);
      assert.equal(realAgents(store, log, off.config).coach, undefined);
      const { coach } = realAgents(store, log, on.config);
      assert.ok(coach);
      assert.equal(coach.provider("k").id, "tirion-coach");
      await assert.rejects(coach.input("missing"), /unknown mutant: missing/);
      const { key } = store.enqueue({
        repo: "r",
        commit: git("rev-parse", "HEAD"),
        file: "a.js",
        line: 1,
        column: 11,
        mutatorName: "NumberLiteral",
        replacement: "2",
      });
      const text = await coach.input(key);
      assert.match(text, /Mutant in a\.js: NumberLiteral/);
      assert.ok(text.includes("1 | const a = 1;"));
      // Changed copies, in the target and in the mutant's worktree: the source still comes from the commit.
      const [worktree] = fs.readdirSync(on.config.worktreesDir);
      for (const copy of [target, path.join(on.config.worktreesDir, worktree)]) {
        fs.writeFileSync(path.join(copy, "a.js"), "const a = 2;\n");
      }
      const again = await coach.input(key);
      assert.ok(again.includes("1 | const a = 1;"));
      assert.ok(!again.includes("1 | const a = 2;"));
    } finally {
      log.close();
      store.close();
    }
  }));

test("the real Coach's input holds an earlier mutant's lesson, and survives a broken lessons file", () =>
  withDir(async (dir) => {
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    const target = path.join(dir, "target");
    const runsDir = path.join(dir, "runs");
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: target, encoding: "utf8" }).trim();
      const commit = (message: string) => {
        git("add", "-A");
        git("-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
      };
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, "a.js"), "const a = 1;\n");
      git("init", "-q", "-b", "main");
      commit("init");
      const base = git("rev-parse", "HEAD");
      const config = realConfigFromEnv({ ...baseEnv(dir), TARGET_DIR: target, COACH: "1" }, runsDir);
      assert.ok(config.ok);
      const { coach } = realAgents(store, log, config.config);
      assert.ok(coach);
      const mutant = { repo: "r", commit: base, file: "a.js", line: 1, column: 11, mutatorName: "NumberLiteral" };
      const first = store.enqueue({ ...mutant, replacement: "2" }).key;
      const second = store.enqueue({ ...mutant, replacement: "3" }).key;
      for (const to of ["tested", "survived", "hunting", "auditing"] as const) {
        store.transition(first, to);
      }
      store.sendBack(first, "gate 4: the mutant survived");
      store.transition(first, "auditing");
      store.transition(first, "accepted");
      git("checkout", "-q", "-b", branchFor(first));
      fs.writeFileSync(path.join(target, "a.test.js"), "assert.equal(a, 1);\n");
      commit("test");
      git("checkout", "-q", "main");

      const text = await coach.input(second);
      const lessons = text.split("----- BEGIN LESSONS -----\n")[1];
      assert.match(lessons, /replaced with "2"/);
      assert.match(lessons, /Rejected: gate 4: the mutant survived/);
      assert.ok(lessons.includes("assert.equal(a, 1);"));

      fs.rmSync(path.join(runsDir, "lessons.db"));
      for (const suffix of ["-wal", "-shm"]) {
        fs.rmSync(path.join(runsDir, `lessons.db${suffix}`), { force: true });
      }
      fs.writeFileSync(path.join(runsDir, "lessons.db"), "this is not a database, only text\n".repeat(100));
      const without = await coach.input(second);
      assert.equal(without, text.split("\n\nNotes from other mutants")[0]);
      const events = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as LogEvent);
      const skipped = events.filter((e) => e.type === "coach.lessons_skipped");
      assert.equal(skipped.length, 1);
      assert.equal(skipped[0].agent, "coach");
      assert.equal(skipped[0].data.key, second);
      assert.equal(typeof skipped[0].data.reason, "string");
    } finally {
      log.close();
      store.close();
    }
  }));

test("realAgents wires the Hunter and Auditor to the store", () =>
  withDir(async (dir) => {
    const parsed = realConfigFromEnv(baseEnv(dir), dir);
    assert.ok(parsed.ok);
    const config: RealConfig = parsed.config;
    const store = openStore(path.join(dir, "state.db"));
    const log = openRunLog(dir);
    try {
      const agents = realAgents(store, log, config);
      await assert.rejects(agents.hunt("missing"), /unknown mutant: missing/);
      await assert.rejects(agents.audit("missing"), /unknown mutant: missing/);
    } finally {
      log.close();
      store.close();
    }
  }));
