import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { changedFiles, ensureWorktree } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";
import type { RunLog } from "../log/runlog.ts";
import { TERMINAL_STATUSES } from "../store/db.ts";
import type { Mutant, Store } from "../store/db.ts";

const CONTEXT_LINES = 3;
const MAX_BUFFER = 256 * 1024 * 1024;
const NODE_TIMEOUT_GRACE_SEC = 60;
const KEY_PREFIX_LENGTH = 12;
const REASON_MAX_LENGTH = 300;
const TRANSIENT_PATTERN = /rate.?limit|\b429\b|overloaded|server error|stream failed|stopped before it answered|\b50[0-4]\b/i;
const MODEL_MISSING_PATTERN = /couldn't find the model|choose another model|unknown model|no such model/i;
const EQUIVALENT_PREFIX = "EQUIVALENT:";

export interface HunterDeps {
  store: Store;
  log: RunLog;
  repoDir: string;
  worktreesDir: string;
  tirion: string[];
  testCommand: string;
  timeoutSec: number;
  maxAttempts: number;
  backoff: { baseMs: number; capMs: number; maxRetries: number };
  providerProfile?: string;
  baseModel?: string;
  sleep?: (ms: number) => Promise<void>;
}

export type HuntOutcome = { kind: "auditing"; sessionId: string } | { kind: "stuck"; reason: string };

export type Classification =
  | { kind: "ok"; finalText: string; sessionId: string | null }
  | { kind: "transient" }
  | { kind: "failed"; reason: string }
  /** A bug in our call or in Tirion's config (bad flags, missing model): never retried. */
  | { kind: "bad-flags" };

interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

type AttemptOutcome = HuntOutcome | { kind: "retry"; reason: string };

/** "mn-" + first 12 chars of key + "-a" + attempt. Deterministic, so a crash retry finds the same session. */
export function sessionIdFor(key: string, attempt: number): string {
  return `mn-${key.slice(0, KEY_PREFIX_LENGTH)}-a${attempt}`;
}

function numberedExcerpt(source: string, startLine: number, endLine: number): string {
  const lines = source.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  const from = Math.max(1, startLine - CONTEXT_LINES);
  const to = Math.min(lines.length, endLine + CONTEXT_LINES);
  const width = String(to).length;
  const out: string[] = [];
  for (let n = from; n <= to; n++) {
    out.push(`${String(n).padStart(width)} | ${lines[n - 1]}`);
  }
  return out.join("\n");
}

/** The task text for Tirion. Pure function. */
export function buildHuntPrompt(m: Mutant, source: string, testCommand: string): string {
  const endLine = m.endLine ?? m.line;
  const endColumn = m.endColumn ?? m.column;
  return [
    `You are killing one surviving mutant in ${m.file}.`,
    "",
    `Mutant: ${m.mutatorName} replaces the code from line ${m.line}, column ${m.column} to line ${endLine}, column ${endColumn} with ${JSON.stringify(m.replacement)}.`,
    "",
    `Original source of ${m.file}, from 3 lines before the range to 3 lines after it:`,
    numberedExcerpt(source, m.line, endLine),
    "",
    "Your job: write a test that passes on the current code and would fail if that code range were replaced by the replacement.",
    "",
    "Rules:",
    "- Add or change files only under the target's test directory (test/).",
    "- Never change source files, package.json, lockfiles, or the Stryker, mocha or coverage config.",
    "- Never use .skip, .only, xit, or comments that disable linters or coverage.",
    `- Run \`${testCommand}\` and make sure every test passes before you finish.`,
    `- If the mutant is equivalent (no test can tell the difference), change nothing and start your answer with ${EQUIVALENT_PREFIX} followed by one sentence saying why.`,
    "- Otherwise finish with one or two sentences naming the test you added.",
  ].join("\n");
}

function tryParseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Not JSON: the caller tries another candidate or reports unparsable output.
  }
  return undefined;
}

function parseResult(stdout: string): Record<string, unknown> | undefined {
  const text = stdout.trim();
  const lastLine = text.slice(text.lastIndexOf("\n") + 1);
  return tryParseObject(text) ?? tryParseObject(lastLine);
}

function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim().length > 0) ?? "";
  return line.trim().slice(0, REASON_MAX_LENGTH);
}

/** The `error` field of the result JSON (if any) plus stderr. Never final_text or other stdout. */
function failureText(stdout: string, stderr: string): string {
  const parsed = parseResult(stdout);
  const fromJson = typeof parsed?.error === "string" ? parsed.error : "";
  return `${fromJson}\n${stderr}`;
}

function describeFailure(exitCode: number | null, stdout: string, stderr: string): string {
  const parsed = parseResult(stdout);
  const fromJson = typeof parsed?.error === "string" ? firstLine(parsed.error) : "";
  const detail = fromJson.length > 0 ? fromJson : firstLine(stderr);
  const base = exitCode === null ? "Tirion did not exit normally" : `Tirion exited with ${exitCode}`;
  return detail.length > 0 ? `${base}: ${detail}` : base;
}

function classifyExitZero(stdout: string): Classification {
  const parsed = parseResult(stdout);
  if (parsed === undefined) {
    return { kind: "failed", reason: "unparsable Tirion output" };
  }
  const outcome = parsed.outcome as { status?: unknown } | undefined;
  if (outcome?.status !== "completed" || typeof parsed.final_text !== "string") {
    return { kind: "failed", reason: describeFailure(0, stdout, "") };
  }
  const sessionId = typeof parsed.session_id === "string" ? parsed.session_id : null;
  return { kind: "ok", finalText: parsed.final_text, sessionId };
}

/** Classify one finished Tirion run. Pure function. */
export function classify(exitCode: number | null, stdout: string, stderr: string): Classification {
  if (exitCode === 0) {
    return classifyExitZero(stdout);
  }
  const detail = failureText(stdout, stderr);
  if (exitCode === 2 || MODEL_MISSING_PATTERN.test(detail)) {
    return { kind: "bad-flags" };
  }
  if (exitCode === 75 || (exitCode === 1 && TRANSIENT_PATTERN.test(detail))) {
    return { kind: "transient" };
  }
  if (exitCode === 143) {
    return { kind: "failed", reason: "Tirion was terminated or timed out (exit 143)" };
  }
  return { kind: "failed", reason: describeFailure(exitCode, stdout, stderr) };
}

function runTirion(deps: HunterDeps, args: string[]): Promise<RunResult> {
  const [command, ...prefix] = deps.tirion;
  const timeoutMs = (deps.timeoutSec + NODE_TIMEOUT_GRACE_SEC) * 1000;
  return new Promise((resolve) => {
    execFile(
      command,
      [...prefix, ...args],
      { maxBuffer: MAX_BUFFER, timeout: timeoutMs, encoding: "utf8" },
      (err, stdout, stderr) => {
        if (err === null) {
          resolve({ exitCode: 0, stdout, stderr });
        } else if (typeof err.code === "number") {
          resolve({ exitCode: err.code, stdout, stderr });
        } else {
          const why = err.killed ? `killed (${err.signal ?? "signal"}) after the timeout` : err.message;
          resolve({ exitCode: null, stdout, stderr: stderr.length > 0 ? stderr : why });
        }
      },
    );
  });
}

function tirionArgs(deps: HunterDeps, prompt: string, cwd: string, sessionId: string): string[] {
  const args = [
    "--prompt",
    prompt,
    "--cd",
    cwd,
    "--format",
    "result-json",
    "--prompt-permission-mode",
    "fail-on-ask",
    "--access",
    "workspace",
    "--timeout",
    String(deps.timeoutSec),
    "--session-id",
    sessionId,
    "--resume-existing",
  ];
  if (deps.providerProfile !== undefined) {
    args.push("--build-provider-profile", deps.providerProfile);
  }
  if (deps.baseModel !== undefined) {
    args.push("--build-base-model", deps.baseModel);
  }
  return args;
}

function shortKey(key: string): string {
  return key.slice(0, 8);
}

/** Run Tirion until the result is not transient. Throws on bad flags or too many transient results in a row. */
async function runUntilSettled(
  deps: HunterDeps,
  key: string,
  args: string[],
): Promise<Exclude<Classification, { kind: "transient" } | { kind: "bad-flags" }>> {
  const sleep = deps.sleep ?? ((ms: number) => delay(ms));
  const { baseMs, capMs, maxRetries } = deps.backoff;
  let transients = 0;
  for (;;) {
    const run = await runTirion(deps, args);
    const result = classify(run.exitCode, run.stdout, run.stderr);
    if (result.kind === "bad-flags") {
      throw new Error(`Tirion rejected our flags: ${describeFailure(run.exitCode, run.stdout, run.stderr)}`);
    }
    if (result.kind !== "transient") {
      return result;
    }
    transients++;
    if (transients >= maxRetries) {
      throw new Error(`Tirion unavailable after ${transients} retries`);
    }
    const waitMs = Math.min(baseMs * 2 ** (transients - 1), capMs);
    deps.log.append("hunter", "hunt.retry", `mutant ${shortKey(key)}: Tirion busy, retry ${transients} in ${waitMs} ms`, {
      key,
      retry: transients,
      waitMs,
    });
    await sleep(waitMs);
  }
}

function markStuck(deps: HunterDeps, key: string, reason: string): HuntOutcome {
  deps.store.transition(key, "stuck", { reason });
  deps.log.append("hunter", "hunt.stuck", `mutant ${shortKey(key)}: stuck: ${reason}`, { key, reason });
  return { kind: "stuck", reason };
}

function equivalentReason(finalText: string): string {
  const rest = finalText.trim().slice(EQUIVALENT_PREFIX.length);
  return `equivalent: ${firstLine(rest)}`;
}

async function finishOk(
  deps: HunterDeps,
  m: Mutant,
  attempt: number,
  wt: Worktree,
  ok: Extract<Classification, { kind: "ok" }>,
  startedAt: number,
): Promise<AttemptOutcome> {
  if (ok.finalText.trim().startsWith(EQUIVALENT_PREFIX)) {
    return markStuck(deps, m.key, equivalentReason(ok.finalText));
  }
  const files = await changedFiles(wt);
  if (files.length === 0) {
    return { kind: "retry", reason: "Tirion made no changes" };
  }
  const sessionId = ok.sessionId ?? sessionIdFor(m.key, attempt);
  deps.store.transition(m.key, "auditing", { tirionSessionId: sessionId });
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  deps.log.append("hunter", "hunt.done", `mutant ${shortKey(m.key)}: Tirion wrote ${files.length} file(s) in ${seconds}s`, {
    key: m.key,
    attempt,
    files,
  });
  return { kind: "auditing", sessionId };
}

async function runAttempt(deps: HunterDeps, m: Mutant, attempt: number, fresh: boolean): Promise<AttemptOutcome> {
  const wt = await ensureWorktree(deps.repoDir, deps.worktreesDir, m.key, m.commit, fresh);
  const source = fs.readFileSync(path.join(wt.dir, m.file), "utf8");
  const prompt = buildHuntPrompt(m, source, deps.testCommand);
  deps.log.append("hunter", "hunt.attempt", `mutant ${shortKey(m.key)}: Tirion attempt ${attempt}`, {
    key: m.key,
    attempt,
  });
  const startedAt = Date.now();
  const args = tirionArgs(deps, prompt, wt.dir, sessionIdFor(m.key, attempt));
  const result = await runUntilSettled(deps, m.key, args);
  if (result.kind === "failed") {
    return { kind: "retry", reason: result.reason };
  }
  return finishOk(deps, m, attempt, wt, result, startedAt);
}

function earlyOutcome(m: Mutant): HuntOutcome | undefined {
  if (m.status === "auditing") {
    return { kind: "auditing", sessionId: m.tirionSessionId ?? sessionIdFor(m.key, m.attempts) };
  }
  if (TERMINAL_STATUSES.includes(m.status)) {
    return { kind: "stuck", reason: m.reason ?? m.status };
  }
  if (m.status !== "survived" && m.status !== "hunting") {
    throw new Error(`mutant ${m.key} is ${m.status}, not ready to hunt`);
  }
  return undefined;
}

/** Status is written before any side effect: survived -> hunting, then the attempt counter. */
function startAttempt(deps: HunterDeps, m: Mutant): number {
  if (m.status === "survived") {
    deps.store.transition(m.key, "hunting");
  }
  return m.attempts === 0 ? deps.store.bumpAttempts(m.key) : m.attempts;
}

export async function hunt(deps: HunterDeps, key: string): Promise<HuntOutcome> {
  const m = deps.store.get(key);
  if (m === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  const early = earlyOutcome(m);
  if (early !== undefined) {
    return early;
  }
  let attempt = startAttempt(deps, m);
  let fresh = false;
  let lastReason = "no attempt completed";
  while (attempt <= deps.maxAttempts) {
    const outcome = await runAttempt(deps, m, attempt, fresh);
    if (outcome.kind !== "retry") {
      return outcome;
    }
    lastReason = outcome.reason;
    deps.log.append("hunter", "hunt.retry_attempt", `mutant ${shortKey(key)}: attempt ${attempt} failed: ${outcome.reason}`, {
      key,
      attempt,
      reason: outcome.reason,
    });
    attempt = deps.store.bumpAttempts(key);
    fresh = true;
  }
  return markStuck(deps, key, `Tirion failed ${deps.maxAttempts} times: ${lastReason}`);
}
