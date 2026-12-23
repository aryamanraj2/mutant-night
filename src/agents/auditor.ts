import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { changedFiles, commitAll, diffPatch, ensureWorktree, git } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";
import type { RunLog } from "../log/runlog.ts";
import type { Mutant, Store } from "../store/db.ts";
import { childEnv } from "./child-env.ts";
import { replacementCode } from "./hunter.ts";

export const DEFAULT_TEST_TIMEOUT_MS = 5 * 60 * 1000;
export const DEFAULT_TEST_DIRS: readonly string[] = ["test/"];

const DEFAULT_MAX_SEND_BACKS = 2;
const SHORT_KEY_LENGTH = 12;
const OUTPUT_TAIL_LINES = 15;
const MAX_OUTPUT_BYTES = 1024 * 1024;

export interface AuditorDeps {
  store: Store;
  log: RunLog;
  repoDir: string; // target fork checkout
  worktreesDir: string; // same dir the Hunter used
  testCommand: string[]; // the target's full suite; run with spawn (no shell), cwd = worktree
  testTimeoutMs?: number; // default 5 minutes
  testDirs?: string[]; // default ["test/"]
  maxSendBacks?: number; // times a failed test goes back to the Hunter, default 2
  ownFile?: boolean; // gate 1 also wants every test in its own new file, default false
}

export type GateResult = { ok: true } | { ok: false; gate: number; reason: string };

export type AuditOutcome =
  | { verdict: "gates-passed"; commit: string }
  | { verdict: "rejected"; reason: string }
  | { verdict: "sent-back"; reason: string }
  | { verdict: "skipped"; status: string };

const LOCKFILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json"]);
const CONFIG_PREFIXES = [".mocharc", ".c8rc", ".nycrc", ".eslintrc", "eslint.config", ".stryker", "stryker.conf", "stryker.config"];
const CONFIG_NAMES = new Set(["package.json", ".eslintignore", "sonar-project.properties", ".sonarcloud.properties"]);

function isForbiddenConfig(file: string): boolean {
  const base = path.posix.basename(file);
  if (CONFIG_NAMES.has(base) || LOCKFILES.has(base)) {
    return true;
  }
  return CONFIG_PREFIXES.some((prefix) => base.startsWith(prefix));
}

function normalizeDir(dir: string): string {
  return dir.endsWith("/") ? dir : `${dir}/`;
}

/**
 * Gate 1. Every changed file must sit under one of testDirs. package.json, lockfiles and tool config
 * (stryker, mocha, c8/nyc, eslint, sonar) are rejected anywhere, even under a test dir.
 */
export function checkFiles(files: string[], testDirs: string[]): GateResult {
  if (files.length === 0) {
    return { ok: false, gate: 1, reason: "no test written" };
  }
  const dirs = testDirs.map(normalizeDir);
  for (const file of files) {
    if (isForbiddenConfig(file)) {
      return { ok: false, gate: 1, reason: `config or package file changed: ${file}` };
    }
    if (!dirs.some((dir) => file.startsWith(dir))) {
      return { ok: false, gate: 1, reason: `changed file outside the test dirs: ${file}` };
    }
  }
  return { ok: true };
}

/**
 * Gate 1 with `ownFile`: no file that existed before may be touched, and each new file is named after the
 * mutant, so two mutant branches can never conflict.
 */
export function checkOwnFile(files: string[], notNew: string[], key: string): GateResult {
  if (notNew.length > 0) {
    return { ok: false, gate: 1, reason: `put the test in its own new file, do not change an existing one: ${notNew[0]}` };
  }
  const key8 = key.slice(0, 8);
  const misnamed = files.find((file) => !path.posix.basename(file).includes(key8));
  if (misnamed !== undefined) {
    return { ok: false, gate: 1, reason: `the test file's name must contain ${key8}: ${misnamed}` };
  }
  return { ok: true };
}

/** Files changed against the base that are not newly added. Call after `changedFiles`, which stages everything. */
async function filesNotNew(wt: Worktree): Promise<string[]> {
  const out = await git(wt.dir, [
    "diff", "--cached", "--name-only", "-z", "--no-renames", "--diff-filter=a", wt.baseRef, "--", ".", ":(exclude)node_modules",
  ]);
  return out.split("\0").filter((f) => f.length > 0);
}

async function gateChangedFiles(deps: AuditorDeps, wt: Worktree, key: string): Promise<GateResult> {
  const files = await changedFiles(wt);
  const result = checkFiles(files, deps.testDirs ?? [...DEFAULT_TEST_DIRS]);
  if (!result.ok || deps.ownFile !== true) {
    return result;
  }
  return checkOwnFile(files, await filesNotNew(wt), key);
}

const FORBIDDEN_ADDED = [
  ".skip(",
  ".only(",
  "xit(",
  "xdescribe(",
  "xtest(",
  "NOSONAR",
  "istanbul ignore",
  "c8 ignore",
  "eslint-disable",
  // A test that reads the source or starts a process can kill a mutant without testing any behaviour.
  "readFileSync",
  "readFile(",
  "createReadStream",
  "child_process",
];
const FORBIDDEN_REMOVED = ["assert", "expect(", ".should"];

function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && /\w|\$/.test(ch);
}

/** True when `pattern` occurs in `line`; a pattern that starts with a letter must not continue an identifier (so `exit(` is not `xit(`). */
function containsPattern(line: string, pattern: string): boolean {
  const needsBoundary = /^[A-Za-z]/.test(pattern);
  let from = line.indexOf(pattern);
  while (from !== -1) {
    if (!needsBoundary || !isIdentifierChar(line[from - 1])) {
      return true;
    }
    from = line.indexOf(pattern, from + 1);
  }
  return false;
}

function firstMatch(line: string, patterns: string[]): string | undefined {
  return patterns.find((p) => containsPattern(line, p));
}

function headerPath(line: string): string | undefined {
  const rest = line.slice(4);
  if (rest.startsWith("a/") || rest.startsWith("b/")) {
    return rest.slice(2);
  }
  return undefined;
}

/**
 * Gate 2. Scans a unified diff: added lines must not carry skip/only/ignore markers, read files or start
 * processes; removed lines must not carry assertions. The reason names the pattern and the file.
 */
export function checkPatch(patch: string): GateResult {
  let file = "(unknown file)";
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
    } else if (!inHunk && (line.startsWith("--- ") || line.startsWith("+++ "))) {
      file = headerPath(line) ?? file;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      const hit = firstMatch(line.slice(1), FORBIDDEN_ADDED);
      if (hit !== undefined) {
        return { ok: false, gate: 2, reason: `forbidden pattern "${hit}" added in ${file}` };
      }
    } else if (inHunk && line.startsWith("-")) {
      const hit = firstMatch(line.slice(1), FORBIDDEN_REMOVED);
      if (hit !== undefined) {
        return { ok: false, gate: 2, reason: `assertion removed ("${hit}") in ${file}` };
      }
    }
  }
  return { ok: true };
}

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetOf(source: string, starts: number[], line: number, column: number): number {
  if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || line > starts.length || column < 1) {
    throw new Error(`mutant position ${line}:${column} is outside the source`);
  }
  const lineStart = starts[line - 1];
  const lineEnd = line < starts.length ? starts[line] - 1 : source.length;
  const offset = lineStart + column - 1;
  if (offset > lineEnd) {
    throw new Error(`mutant position ${line}:${column} is outside the source`);
  }
  return offset;
}

/** Replace the 1-based [line:column, endLine:endColumn) range with the replacement. End column is exclusive. */
export function applyMutant(
  source: string,
  m: Pick<Mutant, "line" | "column" | "endLine" | "endColumn" | "mutatorName" | "replacement">,
): string {
  if (m.endLine === null || m.endColumn === null) {
    throw new Error("mutant has no end position");
  }
  const starts = lineStarts(source);
  const from = offsetOf(source, starts, m.line, m.column);
  const to = offsetOf(source, starts, m.endLine, m.endColumn);
  if (to < from) {
    throw new Error("mutant end position is before its start");
  }
  return source.slice(0, from) + replacementCode(m) + source.slice(to);
}

interface CommandResult {
  code: number | null;
  timedOut: boolean;
  output: string;
}

function killGroup(child: ChildProcess): void {
  try {
    // The command runs detached, so a negative pid reaches its whole process group (test workers included).
    process.kill(-(child.pid as number), "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

function runCommand(argv: string[], cwd: string, timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    let timedOut = false;
    let output = "";
    let settled = false;
    const finish = (code: number | null, extra = ""): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({ code, timedOut, output: output + extra });
    };
    const child = spawn(argv[0], argv.slice(1), { cwd, env: childEnv(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const collect = (chunk: Buffer): void => {
      output += chunk.toString("utf8");
      if (output.length > MAX_OUTPUT_BYTES) {
        output = output.slice(output.length - MAX_OUTPUT_BYTES);
      }
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (err) => finish(null, err.message));
    child.on("close", (code) => finish(code));
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, timeoutMs);
  });
}

function tailLines(output: string): string {
  const lines = output.split("\n");
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return lines.slice(-OUTPUT_TAIL_LINES).join("\n");
}

function shortKey(key: string): string {
  return key.slice(0, SHORT_KEY_LENGTH);
}

function markerPathFor(deps: AuditorDeps, key: string): string {
  return path.join(deps.worktreesDir, `${shortKey(key)}.mutant-applied`);
}

/** Gates 3 and 5: the full suite (new test included) passes on the original code. */
async function gateSuitePasses(deps: AuditorDeps, wt: Worktree): Promise<GateResult> {
  const result = await runCommand(deps.testCommand, wt.dir, deps.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS);
  if (result.code === 0 && !result.timedOut) {
    return { ok: true };
  }
  const why = result.timedOut ? "timed out" : `exit ${result.code}`;
  return { ok: false, gate: 3, reason: `suite fails on the original code (${why})\n${tailLines(result.output)}` };
}

/** Gate 4: with the mutant applied the suite must fail or time out. The source is always restored. */
async function gateKillsMutant(deps: AuditorDeps, wt: Worktree, m: Mutant, marker: string): Promise<GateResult> {
  const target = path.join(wt.dir, m.file);
  const original = fs.readFileSync(target, "utf8");
  const mutated = applyMutant(original, m);
  // Marker first: if we die while the mutant is applied, the next run knows to restore the file.
  fs.writeFileSync(marker, `${m.file}\n`);
  let result: CommandResult;
  try {
    fs.writeFileSync(target, mutated);
    result = await runCommand(deps.testCommand, wt.dir, deps.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS);
  } finally {
    fs.writeFileSync(target, original);
    fs.rmSync(marker, { force: true });
  }
  if (result.code === 0 && !result.timedOut) {
    return { ok: false, gate: 4, reason: "the new test does not kill the mutant" };
  }
  return { ok: true };
}

async function recoverFromCrash(wt: Worktree, m: Mutant, marker: string): Promise<void> {
  if (!fs.existsSync(marker)) {
    return;
  }
  await git(wt.dir, ["checkout", m.commit, "--", m.file]);
  fs.rmSync(marker, { force: true });
}

/**
 * A failed gate: send the mutant back to the Hunter while it has a send-back left and `retry` is true,
 * else reject it. The store is written before the log.
 */
export function failGate(deps: AuditorDeps, key: string, gate: number, reason: string, retry = true): AuditOutcome {
  const full = `gate ${gate}: ${reason}`;
  const short = key.slice(0, 8);
  const used = deps.store.sendBacks(key);
  if (retry && used < (deps.maxSendBacks ?? DEFAULT_MAX_SEND_BACKS)) {
    deps.store.sendBack(key, full);
    deps.log.append("auditor", "audit.sent_back", `mutant ${short}: sent back (${full})`, {
      key,
      gate,
      reason: full,
      sendBack: used + 1,
    });
    return { verdict: "sent-back", reason: full };
  }
  deps.store.transition(key, "rejected", { reason: full });
  deps.log.append("auditor", "audit.rejected", `mutant ${short}: rejected (${full})`, {
    key,
    gate,
    reason: full,
  });
  return { verdict: "rejected", reason: full };
}

type Gate = () => Promise<GateResult>;

/** Run the gates in order and stop at the first that fails. */
async function runInOrder(gates: Gate[]): Promise<GateResult> {
  for (const gate of gates) {
    const result = await gate();
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true };
}

/** Run gates 1 to 5 for one mutant in `auditing`. A mutant that passes stays `auditing` with its test committed. */
export async function runGates(deps: AuditorDeps, key: string): Promise<AuditOutcome> {
  const m = deps.store.get(key);
  if (m === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  if (m.status !== "auditing") {
    return { verdict: "skipped", status: m.status };
  }
  const wt = await ensureWorktree(deps.repoDir, deps.worktreesDir, key, m.commit, false);
  const marker = markerPathFor(deps, key);
  await recoverFromCrash(wt, m, marker);

  const diffGates: Gate[] = [() => gateChangedFiles(deps, wt, m.key), async () => checkPatch(await diffPatch(wt))];
  const result = await runInOrder([
    ...diffGates,
    () => gateSuitePasses(deps, wt),
    () => gateKillsMutant(deps, wt, m, marker),
  ]);
  if (!result.ok) {
    return failGate(deps, m.key, result.gate, result.reason);
  }
  // The suite may have written files since gates 1 and 2 looked: check again what is about to be committed.
  const late = await runInOrder(diffGates);
  if (!late.ok) {
    return failGate(deps, m.key, late.gate, `after the tests ran: ${late.reason}`);
  }

  const commit = await commitAll(wt, `test: kill mutant ${m.key.slice(0, 8)} (${m.mutatorName} at ${m.file}:${m.line})`);
  deps.log.append("auditor", "audit.gates_passed", `mutant ${m.key.slice(0, 8)}: gates 1-5 passed`, {
    key: m.key,
    commit,
  });
  return { verdict: "gates-passed", commit };
}
