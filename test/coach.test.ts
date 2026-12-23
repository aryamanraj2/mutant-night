import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { coachAgent, coachInput, tirionCoachProvider } from "../src/agents/coach.ts";
import type { CoachDeps } from "../src/agents/coach.ts";
import type { TirionRun, TirionRunner } from "../src/agents/tirion-runner.ts";
import { openRunLog } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import type { Mutant } from "../src/store/db.ts";

const KEY = "0123456789abcdef";

const MUTANT = {
  key: KEY,
  file: "src/a.js",
  line: 3,
  column: 10,
  endLine: 3,
  endColumn: 13,
  mutatorName: "EqualityOperator",
  replacement: "!==",
} as Mutant;

function answer(finalText: string): TirionRun {
  const result = {
    schema_version: 1,
    session_id: "sess_coach",
    outcome: { status: "completed" },
    exit_code: 0,
    exit_classification: "success",
    turn_ids: ["turn-1"],
    final_text: finalText,
    stop_reason: "end_turn",
    usage: {},
  };
  return { exitCode: 0, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

interface Setup {
  deps: CoachDeps;
  calls: string[];
  inputs: { argv: string[]; cwd: string; timeoutMs: number }[];
  events: () => LogEvent[];
}

async function withCoach(run: TirionRun, extra: Partial<CoachDeps>, fn: (setup: Setup) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-coach-"));
  const log = openRunLog(dir);
  const calls: string[] = [];
  const inputs: Setup["inputs"] = [];
  const runner: TirionRunner = {
    async run(input) {
      calls.push("run");
      inputs.push(input);
      return run;
    },
    async killOrphan() {
      calls.push("killOrphan");
      return undefined;
    },
    dispose() {},
  };
  const deps: CoachDeps = { log, runner, tirion: ["tirion"], workDir: path.join(dir, "coach"), ...extra };
  const events = () =>
    fs
      .readFileSync(path.join(dir, "events.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as LogEvent);
  try {
    await fn({ deps, calls, inputs, events });
  } finally {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function generate(deps: CoachDeps) {
  return tirionCoachProvider(deps, KEY).generate({
    agent: coachAgent.spec,
    tools: [],
    modalities: ["text"],
    messages: [
      { role: "system", content: coachAgent.spec.instructions as string },
      { role: "user", content: "what happened" },
    ],
  });
}

test("coachInput carries the mutant, and truncates the reason and the rejected test between markers", () => {
  const text = coachInput(MUTANT, `${"r".repeat(1500)}CUTR`, `${"d".repeat(4000)}CUTD`, "a\nb\nc\n");
  assert.match(text, /Mutant in src\/a\.js: EqualityOperator .*line 3, column 10 to line 3, column 13 with "!=="\./);
  assert.ok(text.includes(`----- BEGIN AUDITOR OUTPUT -----\n${"r".repeat(1500)}\n----- END AUDITOR OUTPUT -----`));
  assert.ok(text.includes(`----- BEGIN REJECTED TEST -----\n${"d".repeat(4000)}\n----- END REJECTED TEST -----`));
  assert.ok(!text.includes("CUTR") && !text.includes("CUTD"));
  const open = coachInput({ ...MUTANT, endLine: null, endColumn: null }, "why", "diff", "a\nb\nc\n");
  assert.match(open, /line 3, column 10 to line 3, column 10/);
});

test("coachInput brackets the replacement of a LogicalOperator mutant", () => {
  const text = coachInput({ ...MUTANT, mutatorName: "LogicalOperator", replacement: "a || b" }, "why", "diff", "a\n");
  assert.ok(text.includes('with "(a || b)".'));
});

test("coachInput adds the lessons between markers, and is unchanged without any", () => {
  const plain = coachInput(MUTANT, "why", "diff", "a\n");
  assert.equal(coachInput(MUTANT, "why", "diff", "a\n", []), plain);
  assert.ok(!plain.includes("LESSONS"));
  const text = coachInput(MUTANT, "why", "diff", "a\n", ["first lesson", "second lesson"]);
  assert.ok(text.startsWith(`${plain}\n\nNotes from other mutants of this run, which may not apply:\n`));
  assert.ok(text.endsWith("----- BEGIN LESSONS -----\nfirst lesson\n\nsecond lesson\n----- END LESSONS -----"));
  assert.match(coachAgent.spec.instructions as string, /Use a lesson only when it fits this mutant\./);
});

const SOURCE = Array.from({ length: 40 }, (_, i) => `code ${i + 1}`).join("\n") + "\n";

function excerptOf(line: number): string[] {
  const text = coachInput({ ...MUTANT, line, endLine: line }, "why", "diff", SOURCE);
  return text.split("----- BEGIN SOURCE -----\n")[1].split("\n----- END SOURCE -----")[0].split("\n");
}

test("coachInput shows 10 numbered lines around the range, stopping at the file's start and end", () => {
  const middle = excerptOf(20);
  assert.equal(middle.length, 21);
  assert.equal(middle[0], "10 | code 10");
  assert.equal(middle.at(-1), "30 | code 30");
  const start = excerptOf(2);
  assert.equal(start[0], " 1 | code 1");
  assert.equal(start.at(-1), "12 | code 12");
  const end = excerptOf(39);
  assert.equal(end[0], "29 | code 29");
  assert.equal(end.at(-1), "40 | code 40");
});

test("a relative workDir is made absolute for --cd and cwd", () =>
  withCoach(answer("do this"), {}, async (s) => {
    const absolute = s.deps.workDir;
    await generate({ ...s.deps, workDir: path.relative(process.cwd(), absolute) });
    const [{ argv, cwd }] = s.inputs;
    assert.ok(path.isAbsolute(cwd));
    assert.equal(cwd, path.resolve(absolute));
    assert.equal(argv[argv.indexOf("--cd") + 1], cwd);
    assert.ok(fs.statSync(cwd).isDirectory());
  }));

test("the Coach's provider runs Tirion with exactly these arguments, after killOrphan", () =>
  withCoach(answer("do this"), { providerProfile: "claude-plan", baseModel: "claude-sonnet-5-6" }, async (s) => {
    await generate(s.deps);
    assert.deepEqual(s.calls, ["killOrphan", "run"]);
    const [{ argv, cwd, timeoutMs }] = s.inputs;
    const prompt = `${coachAgent.spec.instructions as string}\n\nwhat happened`;
    assert.deepEqual(argv, [
      "tirion",
      "--prompt",
      prompt,
      "--cd",
      s.deps.workDir,
      "--format",
      "result-json",
      "--prompt-permission-mode",
      "fail-on-ask",
      "--access",
      "manual",
      "--ephemeral",
      "--timeout",
      "90",
      "--build-provider-profile",
      "claude-plan",
      "--build-base-model",
      "claude-sonnet-5-6",
    ]);
    assert.equal(cwd, s.deps.workDir);
    assert.ok(fs.statSync(s.deps.workDir).isDirectory());
    assert.equal(timeoutMs, 150_000);
  }));

test("a brief is trimmed, cut to 800 characters, logged once and returned", () =>
  withCoach(answer(`  call it\nwith nothing ${"x".repeat(900)}  `), { timeoutSec: 5 }, async (s) => {
    const response = await generate(s.deps);
    const brief = `call it\nwith nothing ${"x".repeat(900)}`.slice(0, 800);
    assert.equal(response.content, brief);
    const events = s.events();
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "coach.brief");
    assert.equal(events[0].agent, "coach");
    assert.equal(events[0].message, `coach → hunter: mutant 01234567: ${brief.replaceAll("\n", " ").slice(0, 200)}`);
    assert.deepEqual(events[0].data, { key: KEY, brief });
    assert.ok(!s.inputs[0].argv.includes("--build-provider-profile"));
  }));

const FAILURES: { name: string; run: TirionRun; reason: RegExp }[] = [
  { name: "exit 75", run: { exitCode: 75, stdout: "", stderr: "\n  connection lost\nmore" }, reason: /^Tirion busy: connection lost$/ },
  { name: "exit 75 with no stderr", run: { exitCode: 75, stdout: "", stderr: "" }, reason: /^Tirion busy$/ },
  { name: "a long stderr line", run: { exitCode: 75, stdout: "", stderr: "e".repeat(300) }, reason: /^Tirion busy: e{200}$/ },
  { name: "a used-up plan limit", run: { exitCode: 1, stdout: "", stderr: "Usage limit reached" }, reason: /^the plan's limit is used up: Usage limit reached$/ },
  { name: "a timeout", run: { exitCode: null, stdout: "", stderr: "killed after the timeout" }, reason: /killed after the timeout/ },
  { name: "unparsable output", run: { exitCode: 0, stdout: "not json", stderr: "" }, reason: /./ },
  { name: "bad flags", run: { exitCode: 2, stdout: "", stderr: "error: unexpected argument" }, reason: /^Tirion rejected our flags: error: unexpected argument$/ },
  { name: "an empty answer", run: answer("   "), reason: /^empty answer$/ },
];

for (const { name, run, reason } of FAILURES) {
  test(`${name} logs coach.skipped once and throws`, () =>
    withCoach(run, {}, async (s) => {
      await assert.rejects(generate(s.deps), (error: Error) => reason.test(error.message));
      const events = s.events();
      assert.equal(events.length, 1);
      assert.equal(events[0].type, "coach.skipped");
      assert.equal(events[0].agent, "coach");
      assert.match(String(events[0].data.reason), reason);
      assert.equal(events[0].message, `mutant 01234567: no advice (${String(events[0].data.reason)})`);
      assert.equal(s.inputs.length, 1);
    }));
}
