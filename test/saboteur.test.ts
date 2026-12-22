import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../bin/saboteur.ts";
import { parseReport, runSaboteur } from "../src/agents/saboteur.ts";
import type { SaboteurOptions } from "../src/agents/saboteur.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { mutantKey, openStore } from "../src/store/db.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, "fixtures", "stryker-report.json");
const fakeStryker = path.join(here, "fixtures", "fake-stryker.ts");
const fixture: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
const REPO = "aryamanraj2/picomatch";
const FILE = "lib/scan.js";
const REPORT = "reports/mutation/mutation.json";

function makeTarget(root: string): string {
  const target = path.join(root, "target");
  fs.mkdirSync(target);
  const git = (...args: string[]): void => {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], {
      cwd: target,
      stdio: "ignore",
    });
  };
  git("init", "-q");
  fs.writeFileSync(path.join(target, "README.md"), "target\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "init");
  return target;
}

function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-sab-"));
  return fn(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function optionsFor(root: string, target: string, command: string[]): SaboteurOptions {
  return { targetDir: target, repo: REPO, file: FILE, command, reportPath: REPORT, runsDir: path.join(root, "runs") };
}

function openAll(root: string) {
  const runsDir = path.join(root, "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  return { store: openStore(path.join(runsDir, "state.db")), log: openRunLog(runsDir) };
}

async function silenced<T>(fn: () => Promise<T>): Promise<{ result: T; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args: unknown[]) => {
    out.push(args.join(" "));
  };
  console.error = (...args: unknown[]) => {
    err.push(args.join(" "));
  };
  try {
    return { result: await fn(), out, err };
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
}

test("parseReport maps statuses and counts skipped", () => {
  const { mutants, skipped } = parseReport(fixture, REPO, "abc");
  assert.equal(skipped, 2);
  assert.deepEqual(
    mutants.map((m) => m.outcome),
    ["survived", "survived", "killed", "killed", "survived", "survived"],
  );
  assert.equal(mutants[0]?.input.file, FILE);
  assert.equal(mutants[0]?.input.repo, REPO);
  assert.equal(mutants[0]?.input.commit, "abc");
  assert.equal(mutants[0]?.input.line, 23);
  assert.equal(mutants[0]?.input.column, 10);
  assert.equal(mutants[0]?.input.mutatorName, "ConditionalExpression");
  assert.equal(mutants[0]?.input.replacement, "true");
  assert.equal(mutants[4]?.input.replacement, "");
});

test("parseReport keeps end positions", () => {
  const { mutants } = parseReport(fixture, REPO, "abc");
  assert.equal(mutants[0]?.input.endLine, 23);
  assert.equal(mutants[0]?.input.endColumn, 69);
  assert.equal(mutants[3]?.input.endLine, 55);
  assert.equal(mutants[3]?.input.endColumn, 4);
});

function reportWith(mutant: unknown): unknown {
  return { files: { [FILE]: { mutants: [mutant] } } };
}

test("parseReport rejects bad shapes", () => {
  const location = { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } };
  assert.throws(() => parseReport("nope", REPO, "abc"), /not an object/);
  assert.throws(() => parseReport(null, REPO, "abc"), /not an object/);
  assert.throws(() => parseReport({}, REPO, "abc"), /files/);
  assert.throws(() => parseReport({ files: { [FILE]: {} } }, REPO, "abc"), /no mutants array/);
  assert.throws(() => parseReport(reportWith("x"), REPO, "abc"), /not an object/);
  assert.throws(() => parseReport(reportWith({ mutatorName: "A", status: "Killed" }), REPO, "abc"), /no location/);
  assert.throws(() => parseReport(reportWith({ status: "Killed", location }), REPO, "abc"), /mutatorName/);
  assert.throws(
    () => parseReport(reportWith({ mutatorName: "A", status: "Killed", location: { start: {}, end: {} } }), REPO, "abc"),
    /numeric line and column/,
  );
});

test("a full run stores every mutant and logs once", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    try {
      const opts = optionsFor(root, target, [process.execPath, fakeStryker, REPORT]);
      const result = await runSaboteur(store, log, opts);
      assert.equal(result.fromCache, false);
      assert.equal(result.total, 6);
      assert.equal(result.survived, 4);
      assert.equal(result.killed, 2);
      assert.equal(result.skipped, 2);
      assert.match(result.commit, /^[0-9a-f]{40}$/);
      const counts = store.countByStatus();
      assert.equal(counts.survived, 4);
      assert.equal(counts.killed, 2);
      assert.equal(counts.queued, 0);
      assert.equal(counts.tested, 0);
      const rows = Object.values(counts).reduce((sum, n) => sum + n, 0);
      assert.equal(rows, result.total);
      // Same start, mutator and replacement as the first mutant, different end: stored separately.
      const { mutants } = parseReport(fixture, REPO, result.commit);
      const [a, b] = [mutants[0]?.input, mutants[5]?.input];
      assert.ok(a !== undefined && b !== undefined);
      assert.equal(a.line, b.line);
      assert.equal(a.column, b.column);
      assert.notEqual(a.endColumn, b.endColumn);
      assert.ok(store.get(mutantKey(a)) !== undefined);
      assert.ok(store.get(mutantKey(b)) !== undefined);
      assert.notEqual(mutantKey(a), mutantKey(b));
      const logText = fs.readFileSync(path.join(root, "runs", "events.jsonl"), "utf8");
      assert.equal(logText.trim().split("\n").length, 1);
    } finally {
      log.close();
      store.close();
    }
  }));

test("a second run uses the cache and does not call the command", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    try {
      const first = await runSaboteur(store, log, optionsFor(root, target, [process.execPath, fakeStryker, REPORT]));
      const cacheDir = path.join(root, "runs", "saboteur");
      const cached = fs.readdirSync(cacheDir);
      assert.equal(cached.length, 1);
      assert.match(cached[0] ?? "", /^aryamanraj2__picomatch-[0-9a-f]{12}-lib__scan\.js\.json$/);

      const failing = optionsFor(root, target, [process.execPath, "-e", "process.exit(9)"]);
      const second = await runSaboteur(store, log, failing);
      assert.equal(second.fromCache, true);
      assert.equal(second.total, first.total);
      assert.equal(second.survived, first.survived);
      const counts = store.countByStatus();
      assert.equal(counts.survived + counts.killed, 6);
    } finally {
      log.close();
      store.close();
    }
  }));

test("ingesting twice leaves counts and history unchanged", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    try {
      const opts = optionsFor(root, target, [process.execPath, fakeStryker, REPORT]);
      const { commit } = await runSaboteur(store, log, opts);
      const before = store.countByStatus();
      await runSaboteur(store, log, opts);
      assert.deepEqual(store.countByStatus(), before);
      const { mutants } = parseReport(fixture, REPO, commit);
      for (const m of mutants) {
        const history = store.history(store.enqueue(m.input).key);
        assert.equal(history.length, 2);
        assert.deepEqual(
          history.map((h) => h.to),
          ["tested", m.outcome],
        );
      }
    } finally {
      log.close();
      store.close();
    }
  }));

test("a failing command rejects with the exit code and stderr", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    const previous = process.env.FAKE_STRYKER_FAIL;
    process.env.FAKE_STRYKER_FAIL = "1";
    try {
      const opts = optionsFor(root, target, [process.execPath, fakeStryker, REPORT]);
      await assert.rejects(runSaboteur(store, log, opts), /exit code 3[\s\S]*simulated failure/);
      assert.equal(fs.existsSync(path.join(root, "runs", "saboteur")), false);
      assert.equal(store.nextUnfinished(), undefined);
    } finally {
      if (previous === undefined) {
        delete process.env.FAKE_STRYKER_FAIL;
      } else {
        process.env.FAKE_STRYKER_FAIL = previous;
      }
      log.close();
      store.close();
    }
  }));

test("the Stryker command gets PATH but not SONAR_TOKEN", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    const previous = process.env.SONAR_TOKEN;
    process.env.SONAR_TOKEN = "dummy";
    // Exit 1, so that the error carries the program's stderr.
    const script = "console.error('sonar=' + ('SONAR_TOKEN' in process.env) + ' path=' + ('PATH' in process.env)); process.exit(1)";
    try {
      const opts = optionsFor(root, target, [process.execPath, "-e", script]);
      await assert.rejects(runSaboteur(store, log, opts), /\nsonar=false path=true/);
    } finally {
      if (previous === undefined) {
        delete process.env.SONAR_TOKEN;
      } else {
        process.env.SONAR_TOKEN = previous;
      }
      log.close();
      store.close();
    }
  }));

test("an empty command and a timeout are rejected", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const { store, log } = openAll(root);
    try {
      await assert.rejects(runSaboteur(store, log, optionsFor(root, target, [])), /empty command/);
      const slow = { ...optionsFor(root, target, [process.execPath, "-e", "setTimeout(() => {}, 30000)"]), timeoutMs: 200 };
      await assert.rejects(runSaboteur(store, log, slow), /timeout 200ms/);
    } finally {
      log.close();
      store.close();
    }
  }));

test("CLI exits 2 on missing or bad args", async () => {
  const { result, err } = await silenced(async () => {
    const codes = [
      await main([], {}),
      await main(["--target", "x", "--repo", "a/b"], {}),
      await main(["--bogus"], {}),
    ];
    return codes;
  });
  assert.deepEqual(result, [2, 2, 2]);
  assert.ok(err.some((line) => line.startsWith("usage: saboteur")));
});

test("CLI exits 0 on a good run and prints one JSON line", () =>
  withDir(async (root) => {
    const target = makeTarget(root);
    const runsDir = path.join(root, "runs");
    // Pre-seed the report cache so the CLI does not need a real Stryker.
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: target, encoding: "utf8" }).trim();
    const cacheDir = path.join(runsDir, "saboteur");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.copyFileSync(fixturePath, path.join(cacheDir, `aryamanraj2__picomatch-${commit.slice(0, 12)}-lib__scan.js.json`));
    const argv = ["--target", target, "--repo", REPO, "--file", FILE];
    const { result, out } = await silenced(() => main(argv, { NIGHT_RUNS_DIR: runsDir }));
    assert.equal(result, 0);
    assert.equal(out.length, 1);
    const printed = JSON.parse(out[0] ?? "{}") as { total: number; fromCache: boolean };
    assert.equal(printed.total, 6);
    assert.equal(printed.fromCache, true);
  }));
