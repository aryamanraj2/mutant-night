/** Asks bash about every isMatch answer the accepted tests of a run rely on. Reads only: nothing is rejected. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childEnv } from "../src/agents/child-env.ts";
import { BASH_PLACES, bashVersion, findBash, judge, testVerdict } from "../src/cross/judge.ts";
import type { Answer, TestVerdict, Verdict } from "../src/cross/judge.ts";
import { verifyEvents } from "../src/log/runlog.ts";
import type { LogEvent } from "../src/log/runlog.ts";

const USAGE = "usage: TARGET_DIR=<checkout> NIGHT_RUNS_DIR=<runs dir> node bin/cross-examine.ts";
const RECORDER = path.join(import.meta.dirname, "..", "src", "cross", "recorder.ts");
const MOCHA = path.join("node_modules", "mocha", "bin", "mocha.js");
const MOCHA_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const OUTPUT_TAIL = 4000;

const LABELS: Record<TestVerdict, string> = {
  confirmed: "confirmed (bash gives the same answer to every question we could ask)",
  "known-rule": "differs by a known rule",
  suspect: "may lock in a bug",
  "not-checkable": "not checkable",
};

const LIMITS =
  "Not shown: that any difference is a bug. bash and picomatch differ on purpose in places, " +
  "so a difference is a question for a person, and nothing is rejected because of it.";

interface Settings {
  events: string;
  target: string;
  bash: string;
  version: string;
}

interface Tests {
  /** Base names of the test files that were found. */
  files: string[];
  /** One line for each accepted key without exactly one test file. */
  missing: string[];
}

interface Judged {
  answer: Answer;
  verdict: Verdict;
}

function statOf(file: string): Stats | undefined {
  try {
    return statSync(file);
  } catch {
    return undefined;
  }
}

/** What is wrong with TARGET_DIR, or undefined when the tests can be run there. */
function targetProblem(target: string): string | undefined {
  if (target === "") {
    return "TARGET_DIR is required";
  }
  if (!path.isAbsolute(target)) {
    return "TARGET_DIR must be an absolute path";
  }
  if (!statOf(target)?.isDirectory()) {
    return "TARGET_DIR must be an existing directory";
  }
  const absent = ["index.js", MOCHA].find((name) => !existsSync(path.join(target, name)));
  return absent === undefined ? undefined : `the target has no ${absent}: ${target}`;
}

/** The checked settings, or the message that says what is wrong. */
function readSettings(env: NodeJS.ProcessEnv, bash: string | undefined): Settings | string {
  if (bash === undefined) {
    return `no bash 5 or newer found, looked at: ${BASH_PLACES.join(", ")}`;
  }
  const target = env.TARGET_DIR?.trim() ?? "";
  const problem = targetProblem(target);
  if (problem !== undefined) {
    return problem;
  }
  const events = path.join(env.NIGHT_RUNS_DIR ?? "runs", "events.jsonl");
  if (!statOf(events)?.isFile()) {
    return `no log at ${events}`;
  }
  return { events, target: path.resolve(target), bash, version: bashVersion(bash) ?? "(no version)" };
}

/** The accepted keys of a log that verifies, or the message that says where it is broken. */
function acceptedKeys(file: string): string[] | string {
  const text = readFileSync(file, "utf8");
  const result = verifyEvents(text);
  if (!result.ok) {
    return `the log is BROKEN at line ${result.line}: ${result.reason}`;
  }
  const keys = new Set<string>();
  for (const line of text.split("\n").filter((l) => l.length > 0)) {
    const event = JSON.parse(line) as LogEvent;
    const key = event.type === "audit.accepted" ? event.data?.key : undefined;
    if (typeof key === "string") {
      keys.add(key);
    }
  }
  return [...keys];
}

function findTests(target: string, keys: string[]): Tests {
  const dir = path.join(target, "test");
  const names = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
    : [];
  const tests: Tests = { files: [], missing: [] };
  for (const key of keys) {
    const short = key.slice(0, 8);
    const found = names.filter((name) => name.includes(short));
    if (short.length === 8 && found.length === 1) {
      tests.files.push(found[0]);
    } else {
      tests.missing.push(`${JSON.stringify(key)}: ${found.length} files in test/ match its first 8 characters`);
    }
  }
  return tests;
}

/** Runs the tests with the recorder loaded. Returns the answers, or the output of a run that did not pass. */
function record(target: string, files: string[]): Answer[] | string {
  if (files.length === 0) {
    // Mocha without files would run the target's default tests.
    return [];
  }
  const dir = mkdtempSync(path.join(tmpdir(), "cross-answers-"));
  try {
    const output = path.join(dir, "answers.jsonl");
    const tests = files.map((name) => path.join(target, "test", name));
    const result = spawnSync(
      process.execPath,
      [path.join(target, MOCHA), "--reporter", "dot", "--require", RECORDER, ...tests],
      {
        cwd: target,
        env: { ...childEnv(), CROSS_TARGET: target, CROSS_ANSWERS: output },
        encoding: "utf8",
        timeout: MOCHA_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: MAX_OUTPUT_BYTES,
      },
    );
    if (result.status !== 0) {
      const why = result.error?.message ?? `exit ${result.status ?? result.signal}`;
      const printed = `${result.stdout}${result.stderr}`;
      return `the tests did not pass (${why})\n${printed.slice(-OUTPUT_TAIL)}`;
    }
    const lines = existsSync(output) ? readFileSync(output, "utf8").split("\n") : [];
    return lines.filter((l) => l.length > 0).map((l) => JSON.parse(l) as Answer);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function countLines(tests: Tests, judged: Judged[]): string[] {
  const verdicts = tests.files.map((file) =>
    testVerdict(judged.filter((j) => j.answer.file === file).map((j) => j.verdict)),
  );
  const counts = (Object.keys(LABELS) as TestVerdict[]).map(
    (kind) => `${LABELS[kind]}: ${verdicts.filter((v) => v === kind).length}`,
  );
  return [...counts, `missing test file: ${tests.missing.length}`, ...tests.missing.map((m) => `  ${m}`)];
}

/** The line for an answer a person should look at, or nothing. */
function differenceLines({ answer, verdict }: Judged): string[] {
  if (verdict.kind !== "suspect" && verdict.kind !== "known-rule") {
    return [];
  }
  const bash = verdict.kind === "suspect" ? verdict.bash : !answer.answer;
  const rule = verdict.kind === "known-rule" ? verdict.rule : "none known";
  return [
    `${LABELS[verdict.kind]}: ${answer.file ?? "(outside a test)"}`,
    `  input ${JSON.stringify(answer.input)} pattern ${JSON.stringify(answer.pattern)} options ${JSON.stringify(answer.options)}`,
    `  picomatch: ${answer.answer}, bash: ${bash}, rule: ${rule}`,
  ];
}

function reasonLines(judged: Judged[]): string[] {
  const reasons = new Map<string, number>();
  for (const { verdict } of judged) {
    if (verdict.kind === "not-checkable") {
      reasons.set(verdict.why, (reasons.get(verdict.why) ?? 0) + 1);
    }
  }
  const sorted = [...reasons].sort((a, b) => b[1] - a[1]);
  return ["answers not checkable, by reason:", ...sorted.map(([why, count]) => `  ${count}  ${why}`)];
}

function report(version: string, accepted: number, tests: Tests, judged: Judged[]): string {
  const silent = tests.files.filter((file) => judged.every((j) => j.answer.file !== file));
  return [
    `bash ${version}`,
    `accepted tests: ${accepted}`,
    `isMatch calls recorded: ${judged.length}`,
    "",
    ...countLines(tests, judged),
    "",
    ...judged.flatMap(differenceLines),
    ...reasonLines(judged),
    `tests that never call isMatch: ${silent.length}`,
    "",
    LIMITS,
  ].join("\n");
}

/** `given` is the bash to ask. Leaving it out looks for one; passing undefined means there is none. */
export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv,
  ...given: [bash?: string | undefined]
): Promise<number> {
  if (argv.length > 0) {
    console.error(USAGE);
    return 2;
  }
  // Not a default value: that would also replace an explicit undefined.
  const settings = readSettings(env, given.length === 0 ? findBash() : given[0]);
  if (typeof settings === "string") {
    console.error(settings);
    return 2;
  }
  const keys = acceptedKeys(settings.events);
  if (typeof keys === "string") {
    console.error(keys);
    return 1;
  }
  const tests = findTests(settings.target, keys);
  const answers = record(settings.target, tests.files);
  if (typeof answers === "string") {
    console.error(answers);
    return 1;
  }
  // A .mocharc in the target can add its own test files; their calls are not part of the accepted tests.
  const wanted = new Set<string | null>([null, ...tests.files]);
  const judged = answers
    .filter((answer) => wanted.has(answer.file))
    .map((answer) => ({ answer, verdict: judge(settings.bash, answer) }));
  console.log(report(settings.version, keys.length, tests, judged));
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
