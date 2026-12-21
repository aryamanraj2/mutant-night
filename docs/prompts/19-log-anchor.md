# Task 19: anchor the run log's head hash on GitHub every 15 minutes

Context: `src/log/runlog.ts` writes a hash-chained `events.jsonl`, and `verifyFile`/`verifyEvents` return `{ ok: true, count, headHash }`. Idea.md section 5 ("Logs") also says: every 15 minutes the head hash is committed to a `runs/<date>` branch and pushed, which timestamps the chain on GitHub so nobody can rewrite the night afterwards. Nothing does that yet. The watchdog (`bin/watchdog.ts`) is the one process that lives all night, so it runs the anchoring. The crew stays the log's only writer: anchoring only reads `events.jsonl` and never appends to it.

Work in a git worktree of `aryamanraj2/mutant-night` on branch `feat/log-anchor`, made from an up-to-date `main`. Run `npm ci` once before anything else.

Read first: `src/log/runlog.ts`, `src/git/worktree.ts` (`git()`), `bin/watchdog.ts` (`runWatchdog`, `main`, `nightSettingsFromEnv`), `test/watchdog.test.ts`.

## Build

### 1. `src/log/anchor.ts` (new)
```ts
export interface AnchorOptions {
  repoDir: string;   // a git checkout whose remote receives the branch
  remote: string;    // e.g. "origin"
  branch: string;    // e.g. "runs/2026-12-21-night1"
  eventsFile: string;
  env?: NodeJS.ProcessEnv;  // base env for git calls (tests pass identity and HOME here)
}
export type AnchorResult =
  | { ok: true; pushed: boolean; count: number; headHash: string; commit?: string }  // commit undefined when the head did not change
  | { ok: false; error: string };
/** Reads the complete lines of eventsFile, verifies the chain, commits head.json to refs/heads/<branch> without touching
 *  the checkout, and pushes that ref. Never throws. */
export async function anchorOnce(opts: AnchorOptions): Promise<AnchorResult>;
/** Calls anchorOnce every intervalMs (never two at once). stop() clears the timer, waits for a call in flight, then
 *  runs one last anchorOnce and resolves. */
export function startAnchoring(opts: AnchorOptions, intervalMs: number, onResult?: (r: AnchorResult) => void): { stop: () => Promise<void> };
export function anchorBranch(runsDir: string, startedAt: Date): string;  // "runs/<YYYY-MM-DD in UTC>-<basename(runsDir)>"
```
- **Complete lines only.** The crew may be writing while we read: drop a last line that has no trailing newline, then `verifyEvents` the rest. A broken chain returns `{ ok: false }` and anchors nothing.
- **No change, no commit.** When the stored `head.json` at the branch tip already has the same `headHash`, return `{ ok: true, commit: undefined }` and only retry the push if the last push failed (the local ref is ahead of `<remote>/<branch>` or the remote branch does not exist yet).
- **Never touch the checkout.** No checkout, no switch, no stash, no change to HEAD, the index or the working tree of `repoDir`. Use plumbing: write the blob (`git hash-object -w --stdin` or a temp file), build the tree with a temporary index (`GIT_INDEX_FILE=<temp file>`, `git update-index --add --cacheinfo`, `git write-tree`), `git commit-tree <tree> [-p <current tip>] -m "anchor: <count> events, head <first 12 of hash>"`, then `git update-ref refs/heads/<branch> <new> <old>`. The parent is the local `refs/heads/<branch>` tip when it exists.
- `head.json` content (canonical, one line, trailing newline): `{"anchoredAt":"<ISO>","count":<n>,"headHash":"<64 hex>","runsDir":"<basename>"}`.
- **Push:** `git push --porcelain <remote> refs/heads/<branch>:refs/heads/<branch>`, never `--force`. A failed push keeps the local commit; the next call pushes the whole chain of anchors as a fast-forward.
- **Git calls** run through `execFile("git", args)` with an argument array, a timeout of 60 s each, and env `{ ...opts.env, GIT_TERMINAL_PROMPT: "0" }` so a missing credential fails instead of waiting for a person. When the env has no `GIT_AUTHOR_NAME`/`GIT_COMMITTER_NAME`/emails, use `Mutant Night watchdog` / `watchdog@mutant-night.invalid` for both. Reuse `git()` from `src/git/worktree.ts` only if it can take env, stdin and a timeout without changing its existing behaviour; otherwise write a small helper in `anchor.ts`.
- Errors are cut to their last line and at most 200 characters. An error must never contain a URL with credentials in it: replace any `https://<user>:<secret>@` with `https://***@`.

### 2. `bin/watchdog.ts`
- `WatchdogOptions` gets `anchor?: { repoDir: string; remote: string; intervalMs: number }`.
- In `runWatchdog`, after `watchdog.started` is logged, when `opts.anchor` is set: `startAnchoring({ repoDir, remote, branch: anchorBranch(opts.runsDir, new Date()), eventsFile: <runsDir>/events.jsonl, env: opts.env }, intervalMs, print)`. `print` writes one stdout line per call: `anchor: pushed <count> events, head <12 hex>`, `anchor: unchanged (<count> events)`, or `anchor: failed (<error>)`. In the `finally`, `await stop()` before the signal handlers are removed, so the last anchor includes `report.written` (the report runs inside `superviseNight`) and also runs after a SIGINT/SIGTERM stop.
- `main` reads `ANCHOR_MINUTES`: unset or empty means off. Otherwise it must be a number > 0 and <= 120, or `main` prints the error and returns 2, like the other night settings (add it to `nightSettingsFromEnv`). `ANCHOR_REMOTE` defaults to `origin`. `ANCHOR_REPO_DIR` defaults to the repo that holds the watchdog: `path.resolve(import.meta.dirname, "..")`.
- **Off by default on purpose:** tests spread `process.env`, and a default-on anchor would push test runs to GitHub.

### 3. `.env.example`
- Add `ANCHOR_MINUTES=` (empty = off; the night sets 15), `ANCHOR_REMOTE=origin` and `ANCHOR_REPO_DIR=`, each with a one-line comment.
- Fix `AWS_REGION=us-east-1` to `AWS_REGION=us-east-2`. Its comment says: Nova 2 Lite runs only through the `us.` inference profile, and us-east-2 is the region we call from.

### 4. Tests
All git work in tests happens in temp dirs: a bare repo as the remote (`git init --bare`) and a clone with one commit on `main` as `repoDir`. Every git call in tests sets author and committer identity through env, and `HOME`/`GIT_CONFIG_NOSYSTEM=1` point away from the user's config. No test touches this repo's own `.git` or any network.
- `test/anchor.test.ts`:
  - The first anchor creates the remote branch, and `git show <remote>/<branch>:head.json` has the same count and headHash as `verifyFile`.
  - More events give a second commit whose parent is the first, and it is pushed as a fast-forward.
  - With no new events: no new commit, `commit` is undefined.
  - A partial last line (no trailing newline) is ignored: the count excludes it.
  - A tampered line returns `ok: false` and creates no commit.
  - The remote is unreachable (point `remote` at a removed bare repo): `ok: false` while the local ref has advanced. After the remote is back, the next call pushes both anchors.
  - The checkout is untouched: HEAD, `git status --porcelain` and the index file are the same before and after.
  - `startAnchoring` with a short interval anchors at least twice while events are appended, and `stop()` runs a final anchor that includes the last event.
  - An error with `https://user:tok@host/x` shows `https://***@host/x`.
  - `anchorBranch` uses the UTC date and the runs dir basename.
- `test/watchdog.test.ts` (keep every existing test passing unchanged):
  - A fake night with `anchor` set to a temp clone ends with the remote branch's `head.json` count equal to the final `events.jsonl` count, which includes `report.written`.
  - `main` with `ANCHOR_MINUTES` set to `x`, `0` or `500` returns 2.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, no functions nested more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable. No new dependencies.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push for this repo's own code. Leave your changes uncommitted; the human hands them to the orchestrator.

Create or change only: `src/log/anchor.ts`, `test/anchor.test.ts`, `bin/watchdog.ts`, `test/watchdog.test.ts`, `.env.example`. If anything else needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `anchor.ts` at 90% lines or more.
- `test/watchdog.test.ts` and `test/anchor.test.ts` each pass 3 times in a row.
- The same coverage run passes with no git config: `H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H npm run coverage`.

## Verify (run each from the worktree and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-19-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-19-test.log
- H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H npm run coverage > /tmp/mn-19-cov.log 2>&1; echo "exit=$?"; grep -E "All files|anchor|watchdog" /tmp/mn-19-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/anchor.test.ts test/watchdog.test.ts > /tmp/mn-19-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-19-$i.log; done

Commit message (the human uses it; do not commit yourself): feat: anchor the run log head hash on a runs branch

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about, especially how you kept the checkout untouched and how a failed push recovers.
