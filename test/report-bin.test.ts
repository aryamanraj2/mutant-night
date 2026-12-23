import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { cutRange, main } from "../bin/report.ts";
import { verifyFile } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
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
    assert.ok(html.includes("5 practice bugs can&#39;t come back."));
    assert.ok(html.includes("The run log checks out:"));
    // The apps read this file, so it must hold the same night as the page.
    const night = JSON.parse(fs.readFileSync(path.join(dir, "night.json"), "utf8"));
    assert.equal(night.demo, true);
    assert.equal(night.counts.caught, 5);
    assert.equal(night.lights.length, 5);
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
    assert.ok(out[0].includes("If anyone replaced `first && second` on line 2 of lib/a.js with `first || second`"));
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
      assert.ok(out[0].includes("If anyone changed line 2 of lib/a.js (LogicalOperator → `x`)"));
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

const execFileAsync = promisify(execFile);
const REPORT_BIN = path.join(import.meta.dirname, "..", "bin", "report.ts");
const TOKEN = "SECRET-webhook-token-123";

function seedFakeNight(dir: string): void {
  execFileSync(process.execPath, [NIGHT_SHIFT, "--seed-fake", "3"], {
    env: { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" },
    stdio: "ignore",
  });
}

interface Webhook {
  url: string;
  bodies: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}

async function startWebhook(status: number): Promise<Webhook> {
  const bodies: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
      res.statusCode = status;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/api/webhooks/42/${TOKEN}`,
    bodies,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function readEvents(dir: string): LogEvent[] {
  const lines = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").split("\n");
  return lines.filter((l) => l.length > 0).map((l) => JSON.parse(l) as LogEvent);
}

test("--discord posts one message to the webhook and prints only 'discord: sent'", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const hook = await startWebhook(204);
    try {
      const { code, out, err } = await capture(() =>
        main(["--discord"], { NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: hook.url }),
      );
      assert.equal(code, 0);
      assert.deepEqual(err, []);
      assert.equal(out[out.length - 1], "discord: sent");
      assert.equal(hook.bodies.length, 1);
      const body = hook.bodies[0];
      assert.deepEqual(body.allowed_mentions, { parse: [] });
      assert.ok(String(body.content).length <= 2000);
      assert.ok(String(body.content).includes(`Full report: ${path.resolve(dir, "morning-report.html")}`));
      assert.ok(String(body.content).includes("Mutation score:"));
    } finally {
      await hook.close();
    }
  }));

test("--discord with a webhook that answers 500 prints a failure without the URL and still returns 0", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const hook = await startWebhook(500);
    try {
      const { code, out } = await capture(() =>
        main(["--discord"], { NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: hook.url }),
      );
      assert.equal(code, 0);
      assert.equal(out[out.length - 1], "discord: failed (Discord answered HTTP 500)");
      assert.ok(fs.existsSync(path.join(dir, "morning-report.html")));
    } finally {
      await hook.close();
    }
  }));

test("--discord without DISCORD_WEBHOOK_URL says so and still returns 0", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    for (const url of [undefined, ""]) {
      const { code, out } = await capture(() => main(["--discord"], { NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: url }));
      assert.equal(code, 0);
      assert.equal(out[out.length - 1], "discord: DISCORD_WEBHOOK_URL is not set");
    }
    assert.ok(fs.existsSync(path.join(dir, "morning-report.html")));
  }));

test("without --discord nothing is posted even when the URL is set", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const hook = await startWebhook(204);
    try {
      const { code, out } = await capture(() => main([], { NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: hook.url }));
      assert.equal(code, 0);
      assert.ok(out.every((line) => !line.startsWith("discord:")));
      assert.equal(hook.bodies.length, 0);
    } finally {
      await hook.close();
    }
  }));

test("--log appends exactly one report.written event and the log still verifies", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const before = readEvents(dir).length;
    const { code } = await capture(() => main(["--log"], { NIGHT_RUNS_DIR: dir }));
    assert.equal(code, 0);
    const events = readEvents(dir);
    assert.equal(events.length, before + 1);
    const written = events.filter((e) => e.type === "report.written");
    assert.equal(written.length, 1);
    assert.equal(events[events.length - 1], written[0]);
    assert.equal(written[0].agent, "reporter");
    assert.equal(written[0].message, "morning report written (3 accepted, 0 need you)");
    assert.deepEqual(written[0].data, {
      path: path.join(dir, "morning-report.html"),
      summarySource: "fallback",
      discord: "off",
    });
    assert.equal(verifyFile(path.join(dir, "events.jsonl")).ok, true);
  }));

test("without --log the event log is left alone", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const before = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
    assert.equal((await capture(() => main([], { NIGHT_RUNS_DIR: dir }))).code, 0);
    assert.equal(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8"), before);
  }));

test("a model that fails falls back to the numbers, says why on stderr, and the log records 'fallback'", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const { code, out, err } = await capture(() =>
      main(["--log"], { NIGHT_RUNS_DIR: dir, OMEGA_MODEL: "nosuchvendor:model" }),
    );
    assert.equal(code, 0);
    assert.equal(err.length, 1);
    assert.ok(err[0].startsWith("summary: the model failed, using the fallback ("));
    assert.ok(out[0].includes("The mutation score went from"));
    const written = readEvents(dir).filter((e) => e.type === "report.written");
    assert.equal(written[0].data.summarySource, "fallback");
  }));

test("OMEGA_MAX_RUN_USD that is not a positive number returns 2 and prints an error", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    for (const bad of ["x", "0", "-1", ""]) {
      const { code, out, err } = await capture(() => main([], { NIGHT_RUNS_DIR: dir, OMEGA_MAX_RUN_USD: bad }));
      assert.equal(code, 2);
      assert.deepEqual(out, []);
      assert.deepEqual(err, [`OMEGA_MAX_RUN_USD must be a number greater than 0 (got "${bad}")`]);
    }
    assert.ok(!fs.existsSync(path.join(dir, "morning-report.html")));
    assert.equal((await capture(() => main([], { NIGHT_RUNS_DIR: dir, OMEGA_MAX_RUN_USD: "0.5" }))).code, 0);
  }));

test("an unknown argument returns 2 with the usage", async () => {
  const { code, out, err } = await capture(() => main(["--discrod"], { NIGHT_RUNS_DIR: "/nonexistent" }));
  assert.equal(code, 2);
  assert.deepEqual(out, []);
  assert.deepEqual(err, ["usage: node bin/report.ts [--discord] [--log]"]);
});

test("run as a program with --discord --log: the webhook URL is in no stdout, stderr, HTML or log", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const hook = await startWebhook(204);
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [REPORT_BIN, "--discord", "--log"], {
        env: { PATH: process.env.PATH, NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: hook.url, OMEGA_MODEL: "" },
      });
      assert.ok(stdout.includes("discord: sent"));
      assert.equal(hook.bodies.length, 1);
      const everything = [
        stdout,
        stderr,
        fs.readFileSync(path.join(dir, "morning-report.html"), "utf8"),
        fs.readFileSync(path.join(dir, "events.jsonl"), "utf8"),
        fs.readFileSync(path.join(dir, "night-shift.log"), "utf8"),
      ].join("\n");
      assert.ok(!everything.includes(TOKEN));
      assert.ok(!everything.includes(hook.url));
      assert.ok(everything.includes('"discord":"sent"'));
    } finally {
      await hook.close();
    }
  }));

test("run as a program against a dead webhook: the error and the log hold no URL", () =>
  withDir(async (dir) => {
    seedFakeNight(dir);
    const hook = await startWebhook(204);
    const url = hook.url;
    await hook.close();
    const { stdout, stderr } = await execFileAsync(process.execPath, [REPORT_BIN, "--discord", "--log"], {
      env: { PATH: process.env.PATH, NIGHT_RUNS_DIR: dir, DISCORD_WEBHOOK_URL: url, OMEGA_MODEL: "" },
    });
    assert.ok(stdout.includes("discord: failed ("));
    const everything = [stdout, stderr, fs.readFileSync(path.join(dir, "events.jsonl"), "utf8")].join("\n");
    assert.ok(!everything.includes(TOKEN));
    assert.ok(!everything.includes(url));
    assert.ok(everything.includes('"discord":"failed"'));
  }));
