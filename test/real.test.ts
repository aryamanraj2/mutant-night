import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { realAgents, realConfigFromEnv } from "../src/agents/real.ts";
import type { RealConfig } from "../src/agents/real.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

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
      worktreesDir: path.join("/runs", "worktrees"),
      tirion: ["tirion"],
      providerProfile: undefined,
      baseModel: undefined,
      tirionTimeoutSec: 600,
      maxAttempts: 3,
      testTimeoutMs: 300000,
    });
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
  }));

test("realConfigFromEnv: each required var is reported by name", () =>
  withDir((dir) => {
    for (const name of ["TARGET_DIR", "TARGET_REPO", "TARGET_FILE", "TARGET_TEST_COMMAND"]) {
      const env = baseEnv(dir);
      delete env[name];
      const errors = expectErrors(env);
      assert.equal(errors.length, 1, name);
      assert.ok(errors[0].startsWith(name), errors[0]);
    }
    const none = expectErrors({});
    assert.equal(none.length, 4);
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
    for (const name of ["TIRION_TIMEOUT_SEC", "HUNT_MAX_ATTEMPTS", "AUDIT_TEST_TIMEOUT_MS"]) {
      for (const bad of ["abc", "0", "-3", "1.5", "1e3", "99999999999999999999"]) {
        const errors = expectErrors({ ...baseEnv(dir), [name]: bad });
        assert.equal(errors.length, 1, `${name}=${bad}`);
        assert.ok(errors[0].startsWith(name), errors[0]);
      }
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
