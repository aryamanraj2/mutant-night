import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const KEY_PATTERN = /^[0-9a-f]{64}$/;
const SHORT_KEY_LENGTH = 12;
const MAX_BUFFER = 256 * 1024 * 1024;

export interface Worktree {
  repoDir: string;
  dir: string;
  branch: string;
  baseRef: string;
}

interface RegisteredWorktree {
  path: string;
  branch: string | null;
}

/** "mutant/" + first 12 hex chars of the key. Throws on a key that is not 64 lowercase hex chars. */
export function branchFor(key: string): string {
  if (!KEY_PATTERN.test(key)) {
    throw new Error("mutant key must be 64 lowercase hex characters");
  }
  return `mutant/${key.slice(0, SHORT_KEY_LENGTH)}`;
}

/** Run git with an argument array via execFile (never a shell). Rejects with an Error whose message has the args and git's stderr. */
export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: MAX_BUFFER });
    return stdout.trim();
  } catch (err) {
    const stderr = String((err as { stderr?: unknown }).stderr ?? "").trim();
    const reason = stderr.length > 0 ? stderr : (err as Error).message;
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${reason}`, { cause: err });
  }
}

function realPathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    // The path does not exist yet: resolve its parent so symlinked temp roots compare equal.
    const parent = path.dirname(p);
    return parent === p ? p : path.join(realPathOrSelf(parent), path.basename(p));
  }
}

async function listWorktrees(repoDir: string): Promise<RegisteredWorktree[]> {
  const out = await git(repoDir, ["worktree", "list", "--porcelain"]);
  const entries: RegisteredWorktree[] = [];
  for (const block of out.split("\n\n")) {
    let wtPath: string | null = null;
    let branch: string | null = null;
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) {
        wtPath = line.slice("worktree ".length);
      } else if (line.startsWith("branch refs/heads/")) {
        branch = line.slice("branch refs/heads/".length);
      }
    }
    if (wtPath !== null) {
      entries.push({ path: realPathOrSelf(wtPath), branch });
    }
  }
  return entries;
}

async function findRegistered(repoDir: string, dir: string): Promise<RegisteredWorktree | undefined> {
  const target = realPathOrSelf(dir);
  const all = await listWorktrees(repoDir);
  return all.find((w) => w.path === target);
}

async function ensureNodeModulesExcluded(dir: string): Promise<void> {
  const excludeRel = await git(dir, ["rev-parse", "--git-path", "info/exclude"]);
  const excludePath = path.resolve(dir, excludeRel);
  const current = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf8") : "";
  if (current.split("\n").includes("node_modules")) {
    return;
  }
  fs.mkdirSync(path.dirname(excludePath), { recursive: true });
  const prefix = current.length === 0 || current.endsWith("\n") ? "" : "\n";
  fs.writeFileSync(excludePath, `${current}${prefix}node_modules\n`);
}

function linkNodeModules(repoDir: string, dir: string): void {
  const source = path.join(repoDir, "node_modules");
  const link = path.join(dir, "node_modules");
  if (!fs.existsSync(source)) {
    return;
  }
  try {
    fs.lstatSync(link);
  } catch {
    // lstat throws when nothing exists at the link path, which is the case we want to fill.
    fs.symlinkSync(source, link, "dir");
  }
}

async function createWorktree(repoDir: string, dir: string, branch: string, baseRef: string): Promise<void> {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repoDir, ["worktree", "add", "-B", branch, dir, baseRef]);
}

/**
 * A git command killed mid-write leaves index.lock behind and every later one fails. Deleting it is safe: the
 * crew lock allows one crew at a time, and the Hunter kills an orphaned Tirion before it opens the worktree.
 */
async function removeStaleIndexLock(dir: string): Promise<void> {
  const lockRel = await git(dir, ["rev-parse", "--git-path", "index.lock"]);
  fs.rmSync(path.resolve(dir, lockRel), { force: true });
}

async function resetWorktree(dir: string, baseRef: string): Promise<void> {
  await git(dir, ["reset", "--hard", baseRef]);
  await git(dir, ["clean", "-fd"]);
}

/**
 * Create or reuse the worktree for a mutant. Idempotent: safe to call again after a crash.
 */
export async function ensureWorktree(
  repoDir: string,
  worktreesDir: string,
  key: string,
  baseRef: string,
  fresh: boolean,
): Promise<Worktree> {
  const branch = branchFor(key);
  const dir = path.resolve(worktreesDir, key.slice(0, SHORT_KEY_LENGTH));
  const wt: Worktree = { repoDir, dir, branch, baseRef };

  const registered = await findRegistered(repoDir, dir);
  const reusable = registered !== undefined && registered.branch === branch && fs.existsSync(dir);

  if (reusable) {
    await removeStaleIndexLock(dir);
    if (fresh) {
      await resetWorktree(dir, baseRef);
    }
  } else {
    if (registered !== undefined) {
      await git(repoDir, ["worktree", "remove", "--force", dir]).catch(() => undefined);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    await git(repoDir, ["worktree", "prune"]);
    await createWorktree(repoDir, dir, branch, baseRef);
  }

  await ensureNodeModulesExcluded(dir);
  linkNodeModules(repoDir, dir);
  return wt;
}

/** Stage everything (`git add -A`) and return the files changed against baseRef, sorted. Excludes node_modules. */
export async function changedFiles(wt: Worktree): Promise<string[]> {
  await git(wt.dir, ["add", "-A"]);
  const out = await git(wt.dir, ["diff", "--cached", "--name-only", "-z", wt.baseRef, "--", ".", ":(exclude)node_modules"]);
  return out
    .split("\0")
    .filter((f) => f.length > 0)
    .sort((a, b) => a.localeCompare(b));
}

/** Stage everything and return the unified diff against baseRef. */
export async function diffPatch(wt: Worktree): Promise<string> {
  await git(wt.dir, ["add", "-A"]);
  const patch = await git(wt.dir, ["diff", "--cached", wt.baseRef, "--", ".", ":(exclude)node_modules"]);
  // git() trims stdout; a patch needs its trailing newline to be applicable.
  return patch.length > 0 ? `${patch}\n` : patch;
}

/** Commit staged changes with the message; returns the new sha, or the current HEAD sha when nothing changed. */
export async function commitAll(wt: Worktree, message: string): Promise<string> {
  await git(wt.dir, ["add", "-A"]);
  const staged = await git(wt.dir, ["diff", "--cached", "--name-only"]);
  if (staged.length > 0) {
    await git(wt.dir, ["-c", "commit.gpgsign=false", "commit", "--no-verify", "-m", message]);
  }
  return git(wt.dir, ["rev-parse", "HEAD"]);
}

async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  const out = await git(repoDir, ["branch", "--list", branch]);
  return out.length > 0;
}

/** `git worktree remove --force <dir>`, then delete the branch. No error if either is already gone. */
export async function removeWorktree(wt: Worktree): Promise<void> {
  const link = path.join(wt.dir, "node_modules");
  // Drop the symlink first so removal can never touch the main checkout's node_modules.
  if (fs.existsSync(wt.dir) && fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
    fs.unlinkSync(link);
  }
  if ((await findRegistered(wt.repoDir, wt.dir)) !== undefined) {
    await git(wt.repoDir, ["worktree", "remove", "--force", wt.dir]);
  }
  fs.rmSync(wt.dir, { recursive: true, force: true });
  await git(wt.repoDir, ["worktree", "prune"]);
  if (await branchExists(wt.repoDir, wt.branch)) {
    await git(wt.repoDir, ["branch", "-D", wt.branch]);
  }
}
