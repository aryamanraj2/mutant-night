# Task 08: git worktrees per mutant, idempotent

Context: the Hunter (next task) gives Tirion one survived mutant to kill, in its own git worktree of the target fork, on a branch derived from the mutant key. docs/Idea.md section 5 "Crash safety" point 3: a retry after a SIGKILL must reuse or recreate the same branch, so every function here is idempotent. The Auditor will later read the diff from the same worktree. This task builds only the git layer. No GitHub calls, no PRs yet.

Work in the worktree you were opened in, on branch `feat/worktree` (already created from main). Do not switch branches.

## Build

### 1. `src/git/worktree.ts`
```ts
export interface Worktree {
  repoDir: string;   // the target fork checkout (main worktree)
  dir: string;       // <worktreesDir>/<short key>
  branch: string;    // branchFor(key)
  baseRef: string;   // commit sha the branch starts from
}

/** "mutant/" + first 12 hex chars of the key. Throws on a key that is not 64 lowercase hex chars. */
export function branchFor(key: string): string;

/** Run git with an argument array via execFile (never a shell). Rejects with an Error whose message has the args and git's stderr. */
export async function git(cwd: string, args: string[]): Promise<string>;   // stdout, trimmed

/**
 * Create or reuse the worktree for a mutant.
 * - New: `git worktree add -B <branch> <dir> <baseRef>`.
 * - Exists already (dir is a registered worktree on <branch>): reuse it. If fresh is true, reset it to baseRef
 *   (`git reset --hard <baseRef>` + `git clean -fd`) so a retried hunt starts clean.
 * - Dir exists but is not a registered worktree (half-created by a crash): remove the dir, `git worktree prune`, create it new.
 * - If <repoDir>/node_modules exists and <dir>/node_modules does not, symlink it so the target's tests run in the worktree.
 */
export async function ensureWorktree(repoDir: string, worktreesDir: string, key: string, baseRef: string, fresh: boolean): Promise<Worktree>;

/** Stage everything (`git add -A`) and return the files changed against baseRef, sorted with a comparator. Excludes node_modules. */
export async function changedFiles(wt: Worktree): Promise<string[]>;

/** Stage everything and return the unified diff against baseRef (`git diff --cached <baseRef>`). */
export async function diffPatch(wt: Worktree): Promise<string>;

/** Commit staged changes with the message; returns the new sha. Returns the current HEAD sha when there is nothing to commit. */
export async function commitAll(wt: Worktree, message: string): Promise<string>;

/** `git worktree remove --force <dir>`, then delete the branch. No error if either is already gone. */
export async function removeWorktree(wt: Worktree): Promise<void>;
```
`node_modules` must never show up in `changedFiles` or `diffPatch`; make sure the symlink is ignored (for example add `node_modules` to `<dir>/.git/info/exclude`, or the worktree's info/exclude via `git rev-parse --git-path info/exclude`).

### 2. `test/worktree.test.ts`
Each test builds a temp repo with `fs.mkdtempSync`, `git init`, one committed file and a `node_modules/` dir in the main checkout. CI has no git identity: set `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` in `process.env` at the top of the test file (test@example.invalid), so `commitAll` works too. Cover:
- `branchFor` format, and that it throws on a bad key.
- New worktree: dir exists, on the right branch, at baseRef, node_modules symlinked.
- Calling `ensureWorktree` again with `fresh: false` keeps a file written in the worktree; with `fresh: true` it is gone and the tree is back at baseRef.
- Half-created dir (a plain dir at the path, not a worktree) is replaced by a working worktree.
- `changedFiles` and `diffPatch` list a new test file and a modified file, never node_modules.
- `commitAll` returns a new sha; calling it again with no changes returns the same sha.
- `removeWorktree` removes dir and branch, and a second call does not throw.
- `git` rejects with stderr in the message for a bad command.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (move test helpers to top level). Every git call goes through the one `git()` helper with an argument array.
- Do not run git add, git commit or git push in this repo. (Git commands inside the temp test repos are fine.) Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Create only these files: `src/git/worktree.ts`, `test/worktree.test.ts`. No new npm dependencies. If you believe another file needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/git/worktree.ts` at 85% lines or more.
- `git status --short` shows only the two files above.

## Verify (run these and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -18
- for i in 1 2 3; do node --test test/worktree.test.ts 2>&1 | grep -E "^# (pass|fail)"; done

Commit message (the orchestrator uses it; do not commit yourself): feat: idempotent git worktrees per mutant

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
