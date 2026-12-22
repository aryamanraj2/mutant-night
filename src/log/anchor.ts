import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalJson, verifyEvents } from "./runlog.ts";

export interface AnchorOptions {
  repoDir: string; // a git checkout whose remote receives the branch
  remote: string; // e.g. "origin"
  branch: string; // e.g. "runs/2026-12-21-night1"
  eventsFile: string;
  env?: NodeJS.ProcessEnv; // base env for git calls (tests pass identity and HOME here)
}

export type AnchorResult =
  | { ok: true; pushed: boolean; count: number; headHash: string; commit?: string } // commit is undefined when the head did not change
  | { ok: false; error: string };

const GIT_TIMEOUT_MS = 60_000;
const MAX_BUFFER = 16 * 1024 * 1024;
const MAX_ERROR_LENGTH = 200;
const SHORT_HASH_LENGTH = 12;
const HEAD_FILE = "head.json";
// Fixed system directories, so a writable directory earlier in the caller's PATH cannot shadow git.
// Absolute path, so the git command never depends on PATH (/usr/bin/git on macOS and the Ubuntu CI runner).
const GIT_BIN = "/usr/bin/git";
const GIT_PATH = "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin";
const DEFAULT_NAME = "Mutant Night watchdog";
const DEFAULT_EMAIL = "watchdog@mutant-night.invalid";

interface Verified {
  count: number;
  headHash: string;
}

/** Cuts an error to its last non-empty line and 200 characters, and hides credentials in URLs. */
export function sanitizeAnchorError(raw: string): string {
  const redacted = raw.replace(/(https?):\/\/[^\s/]+@/g, "$1://***@");
  const lines = redacted
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const last = lines.length > 0 ? lines[lines.length - 1] : "unknown error";
  return last.slice(0, MAX_ERROR_LENGTH);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** "runs/<YYYY-MM-DD in UTC>-<basename of the runs dir>". */
export function anchorBranch(runsDir: string, startedAt: Date): string {
  const day = startedAt.toISOString().slice(0, 10);
  return `runs/${day}-${path.basename(path.resolve(runsDir))}`;
}

function gitEnv(base: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(base ?? process.env), GIT_TERMINAL_PROMPT: "0", PATH: GIT_PATH };
  env.GIT_AUTHOR_NAME ??= DEFAULT_NAME;
  env.GIT_COMMITTER_NAME ??= DEFAULT_NAME;
  env.GIT_AUTHOR_EMAIL ??= DEFAULT_EMAIL;
  env.GIT_COMMITTER_EMAIL ??= DEFAULT_EMAIL;
  return env;
}

// git through execFile with an argument array (never a shell). Rejects with git's stderr as the message.
function runGit(cwd: string, args: string[], env: NodeJS.ProcessEnv, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      GIT_BIN,
      args,
      { cwd, env, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER },
      (err, stdout, stderr) => {
        if (err !== null) {
          const detail = String(stderr).trim();
          reject(new Error(detail.length > 0 ? detail : err.message));
          return;
        }
        resolve(String(stdout).trim());
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(input);
  });
}

// The crew may be writing while we read: a last line without its newline is not complete yet.
function readCompleteLines(file: string): string {
  const text = fs.readFileSync(file, "utf8");
  if (text.length === 0 || text.endsWith("\n")) {
    return text;
  }
  return text.slice(0, text.lastIndexOf("\n") + 1);
}

async function findTip(repoDir: string, ref: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const out = await runGit(repoDir, ["for-each-ref", "--format=%(refname) %(objectname)", ref], env);
  for (const line of out.split("\n")) {
    const [name, sha] = line.split(" ");
    if (name === ref) {
      return sha;
    }
  }
  return undefined;
}

async function storedHeadHash(repoDir: string, tip: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  try {
    const parsed: unknown = JSON.parse(await runGit(repoDir, ["show", `${tip}:${HEAD_FILE}`], env));
    if (typeof parsed === "object" && parsed !== null && "headHash" in parsed) {
      return typeof parsed.headHash === "string" ? parsed.headHash : undefined;
    }
    return undefined;
  } catch {
    // The tip has no readable head.json: treat the head as changed and write a fresh anchor.
    return undefined;
  }
}

// Builds the commit with plumbing and a temporary index, so the checkout's HEAD, index and files stay as they are.
async function commitHead(
  opts: AnchorOptions,
  env: NodeJS.ProcessEnv,
  tip: string | undefined,
  verified: Verified,
): Promise<string> {
  const { repoDir } = opts;
  const ref = `refs/heads/${opts.branch}`;
  const content =
    canonicalJson({
      anchoredAt: new Date().toISOString(),
      count: verified.count,
      headHash: verified.headHash,
      runsDir: path.basename(path.dirname(path.resolve(opts.eventsFile))),
    }) + "\n";
  const blob = await runGit(repoDir, ["hash-object", "-w", "--stdin"], env, content);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mn-anchor-"));
  try {
    const indexEnv = { ...env, GIT_INDEX_FILE: path.join(tmp, "index") };
    await runGit(repoDir, ["update-index", "--add", "--cacheinfo", `100644,${blob},${HEAD_FILE}`], indexEnv);
    const tree = await runGit(repoDir, ["write-tree"], indexEnv);
    const message = `anchor: ${verified.count} events, head ${verified.headHash.slice(0, SHORT_HASH_LENGTH)}`;
    const parents = tip === undefined ? [] : ["-p", tip];
    const commit = await runGit(
      repoDir,
      ["-c", "commit.gpgsign=false", "commit-tree", tree, ...parents, "-m", message],
      env,
    );
    // The empty old value means "the ref must not exist yet"; a moved ref makes this fail instead of overwriting.
    await runGit(repoDir, ["update-ref", ref, commit, tip ?? ""], env);
    return commit;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function remoteHasTip(opts: AnchorOptions, env: NodeJS.ProcessEnv, tip: string): Promise<boolean> {
  const ref = `refs/heads/${opts.branch}`;
  const out = await runGit(opts.repoDir, ["ls-remote", opts.remote, ref], env);
  return out.split("\n")[0].split("\t")[0] === tip;
}

async function anchorUnchecked(opts: AnchorOptions): Promise<AnchorResult> {
  const env = gitEnv(opts.env);
  const verified = verifyEvents(readCompleteLines(opts.eventsFile));
  if (!verified.ok) {
    return { ok: false, error: `run log fails verification at line ${verified.line}: ${verified.reason}` };
  }
  const { count, headHash } = verified;
  const ref = `refs/heads/${opts.branch}`;
  const tip = await findTip(opts.repoDir, ref, env);

  let commit: string | undefined;
  if (tip === undefined || (await storedHeadHash(opts.repoDir, tip, env)) !== headHash) {
    commit = await commitHead(opts, env, tip, verified);
  } else if (await remoteHasTip(opts, env, tip)) {
    return { ok: true, pushed: false, count, headHash };
  }
  // A failed push leaves the local commit, so the next call pushes the whole chain as a fast-forward.
  await runGit(opts.repoDir, ["push", "--porcelain", opts.remote, `${ref}:${ref}`], env);
  return { ok: true, pushed: true, count, headHash, commit };
}

/**
 * Reads the complete lines of eventsFile, verifies the chain, commits head.json to refs/heads/<branch> without
 * touching the checkout, and pushes that ref. Never throws.
 */
export async function anchorOnce(opts: AnchorOptions): Promise<AnchorResult> {
  try {
    return await anchorUnchecked(opts);
  } catch (err) {
    return { ok: false, error: sanitizeAnchorError(errorText(err)) };
  }
}

async function anchorAndReport(opts: AnchorOptions, onResult?: (r: AnchorResult) => void): Promise<void> {
  const result = await anchorOnce(opts);
  onResult?.(result);
}

// anchorOnce never throws, so only a throwing onResult can land here; it must not crash the night.
function ignoreCallbackError(): void {
  return undefined;
}

/**
 * Calls anchorOnce every intervalMs (never two at once). stop() clears the timer, waits for a call in flight,
 * then runs one last anchorOnce and resolves.
 */
export function startAnchoring(
  opts: AnchorOptions,
  intervalMs: number,
  onResult?: (r: AnchorResult) => void,
): { stop: () => Promise<void> } {
  let inFlight: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (inFlight !== undefined) {
      return;
    }
    inFlight = anchorAndReport(opts, onResult)
      .catch(ignoreCallbackError)
      .finally(() => {
        inFlight = undefined;
      });
  }, intervalMs);
  timer.unref();

  let stopping: Promise<void> | undefined;
  const finish = async (): Promise<void> => {
    clearInterval(timer);
    await inFlight;
    await anchorAndReport(opts, onResult).catch(ignoreCallbackError);
  };
  return {
    stop: () => {
      stopping ??= finish();
      return stopping;
    },
  };
}
