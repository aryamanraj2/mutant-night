import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { RunLog } from "../log/runlog.ts";
import type { MutantInput, Store } from "../store/db.ts";
import { childEnv } from "./child-env.ts";

const execFileAsync = promisify(execFile);

export type Outcome = "killed" | "survived";
export interface ParsedMutant {
  input: MutantInput;
  outcome: Outcome;
}

export interface SaboteurOptions {
  targetDir: string;
  repo: string;
  file: string;
  command?: string[];
  reportPath?: string;
  runsDir: string;
  timeoutMs?: number;
}

export interface SaboteurResult {
  commit: string;
  total: number;
  survived: number;
  killed: number;
  skipped: number;
  fromCache: boolean;
}

const DEFAULT_REPORT_PATH = "reports/mutation/mutation.json";
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_BUFFER = 256 * 1024 * 1024;

const OUTCOMES: Readonly<Record<string, Outcome>> = {
  Survived: "survived",
  NoCoverage: "survived",
  Killed: "killed",
  Timeout: "killed",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readPosition(value: unknown, where: string): { line: number; column: number } {
  if (!isRecord(value) || typeof value.line !== "number" || typeof value.column !== "number") {
    throw new Error(`bad report: ${where} must have numeric line and column`);
  }
  return { line: value.line, column: value.column };
}

function parseMutant(raw: unknown, file: string, repo: string, commit: string): ParsedMutant | "skipped" {
  const where = `mutant in ${file}`;
  if (!isRecord(raw)) {
    throw new Error(`bad report: ${where} is not an object`);
  }
  if (typeof raw.mutatorName !== "string" || typeof raw.status !== "string") {
    throw new Error(`bad report: ${where} needs string mutatorName and status`);
  }
  if (!isRecord(raw.location)) {
    throw new Error(`bad report: ${where} has no location`);
  }
  const outcome = OUTCOMES[raw.status];
  if (outcome === undefined) {
    return "skipped";
  }
  const start = readPosition(raw.location.start, `${where} location.start`);
  const end = readPosition(raw.location.end, `${where} location.end`);
  return {
    outcome,
    input: {
      repo,
      commit,
      file,
      line: start.line,
      column: start.column,
      mutatorName: raw.mutatorName,
      replacement: typeof raw.replacement === "string" ? raw.replacement : "",
      endLine: end.line,
      endColumn: end.column,
    },
  };
}

/** Parse a StrykerJS JSON report (mutation-testing-report-schema 1.x). Throws Error with a clear message on a bad shape. */
export function parseReport(
  report: unknown,
  repo: string,
  commit: string,
): { mutants: ParsedMutant[]; skipped: number } {
  if (!isRecord(report)) {
    throw new Error("bad report: not an object");
  }
  if (!isRecord(report.files)) {
    throw new Error("bad report: missing files object");
  }
  const mutants: ParsedMutant[] = [];
  let skipped = 0;
  for (const [file, entry] of Object.entries(report.files)) {
    if (!isRecord(entry) || !Array.isArray(entry.mutants)) {
      throw new Error(`bad report: file ${file} has no mutants array`);
    }
    for (const raw of entry.mutants) {
      const parsed = parseMutant(raw, file, repo, commit);
      if (parsed === "skipped") {
        skipped += 1;
      } else {
        mutants.push(parsed);
      }
    }
  }
  return { mutants, skipped };
}

function cachePath(opts: SaboteurOptions, commit: string): string {
  const repo = opts.repo.replaceAll("/", "__");
  const file = opts.file.replaceAll("/", "__");
  return path.join(opts.runsDir, "saboteur", `${repo}-${commit.slice(0, 12)}-${file}.json`);
}

function lastLines(text: string, n: number): string {
  return text.trimEnd().split("\n").slice(-n).join("\n");
}

async function runStryker(opts: SaboteurOptions, command: string[], timeoutMs: number): Promise<void> {
  const [program, ...args] = command;
  if (program === undefined) {
    throw new Error("saboteur: empty command");
  }
  try {
    const options = { cwd: opts.targetDir, env: childEnv(), timeout: timeoutMs, maxBuffer: MAX_BUFFER };
    await execFileAsync(program, args, options);
  } catch (err) {
    const e = err as { code?: unknown; killed?: boolean; signal?: string | null; stderr?: unknown };
    const stderr = typeof e.stderr === "string" ? e.stderr : "";
    const how = e.killed === true ? `killed by ${e.signal ?? "signal"} (timeout ${timeoutMs}ms)` : `exit code ${String(e.code)}`;
    throw new Error(`saboteur: ${command.join(" ")} failed with ${how}\n${lastLines(stderr, 20)}`);
  }
}

async function gitHead(targetDir: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: targetDir });
  return stdout.trim();
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function ingest(store: Store, parsed: ParsedMutant): void {
  const mutant = store.enqueue(parsed.input);
  let status = mutant.status;
  if (status === "queued") {
    status = store.transition(mutant.key, "tested").status;
  }
  if (status === "tested") {
    store.transition(mutant.key, parsed.outcome);
  }
}

export async function runSaboteur(store: Store, log: RunLog, opts: SaboteurOptions): Promise<SaboteurResult> {
  const command = opts.command ?? ["npx", "stryker", "run", "--mutate", opts.file];
  const reportPath = opts.reportPath ?? DEFAULT_REPORT_PATH;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const commit = await gitHead(opts.targetDir);
  const cache = cachePath(opts, commit);
  const fromCache = existsSync(cache);
  if (!fromCache) {
    await runStryker(opts, command, timeoutMs);
    writeAtomic(cache, readFileSync(path.join(opts.targetDir, reportPath), "utf8"));
  }

  const { mutants, skipped } = parseReport(JSON.parse(readFileSync(cache, "utf8")), opts.repo, commit);
  for (const parsed of mutants) {
    ingest(store, parsed);
  }

  const survived = mutants.filter((m) => m.outcome === "survived").length;
  const result: SaboteurResult = {
    commit,
    total: mutants.length,
    survived,
    killed: mutants.length - survived,
    skipped,
    fromCache,
  };
  log.append("saboteur", "scan.done", `${opts.file}: ${result.total} mutants, ${survived} survived`, {
    file: opts.file,
    ...result,
  });
  return result;
}
