# Task 10: Auditor gates 1 to 5, deterministic

Context: merged on main: store (mutants carry `endLine`/`endColumn`), run log, workflow with fakes, watchdog, Saboteur, git worktrees per mutant (`src/git/worktree.ts`). The Hunter (task 09, built in parallel) leaves a mutant in status `auditing` with Tirion's test in the mutant's worktree. This task builds the Auditor's local gates from docs/Idea.md section 5 ("Auditor gates", gates 1 to 5). Gate 6 (PR on the fork + SonarQube quality gate) and the final `accepted` transition come in task 11, so a mutant that passes gates 1 to 5 stays `auditing` with its test committed on its branch. The Auditor is a deterministic program, never a model's opinion.

Work on a new branch from the checkout you were opened in: `git checkout main && git pull && git checkout -b feat/auditor` (creating the branch is allowed; commits are not).

## Build

### 1. `src/agents/auditor.ts`
```ts
import type { Mutant, Store } from "../store/db.ts";
import type { RunLog } from "../log/runlog.ts";

export interface AuditorDeps {
  store: Store;
  log: RunLog;
  repoDir: string;          // target fork checkout
  worktreesDir: string;     // same dir the Hunter used
  testCommand: string[];    // the target's full suite, e.g. ["npx", "mocha", "--reporter", "dot"]; run with execFile, cwd = worktree
  testTimeoutMs: number;    // default 5 minutes
  testDirs: string[];       // default ["test/"]
}

export type GateResult = { ok: true } | { ok: false; gate: number; reason: string };

/** Gate 1. Every changed file must sit under one of testDirs. Any package.json, lockfile (package-lock.json, yarn.lock, pnpm-lock.yaml, npm-shrinkwrap.json) or config for stryker, mocha (.mocharc*), c8/nyc/istanbul (.c8rc*, .nycrc*), eslint, or sonar anywhere is rejected, even under a test dir. An empty list is rejected ("no test written"). */
export function checkFiles(files: string[], testDirs: string[]): GateResult;

/** Gate 2. Scans a unified diff. Added lines must not contain .skip( .only( xit( xdescribe( xtest( NOSONAR, istanbul ignore, c8 ignore, eslint-disable. Removed lines must not contain an assertion (assert, expect(, .should). Reason names the pattern and the file (from the "+++ b/<path>" header). */
export function checkPatch(patch: string): GateResult;

/** Replace the 1-based [line:column, endLine:endColumn) range with the replacement. End column is exclusive. Throws if the range is outside the source or endLine/endColumn is null. */
export function applyMutant(source: string, m: Pick<Mutant, "line" | "column" | "endLine" | "endColumn" | "replacement">): string;

export type AuditOutcome =
  | { verdict: "gates-passed"; commit: string }
  | { verdict: "rejected"; reason: string }
  | { verdict: "skipped"; status: string };   // the mutant was not in `auditing`

export async function runGates(deps: AuditorDeps, key: string): Promise<AuditOutcome>;
```
Check `applyMutant` against a real Stryker location: picomatch `lib/scan.js` line 23 is `  return code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;` and Stryker reports a mutant at start 23:10, end 23:69. Columns are 1-based, so the range starts at the `c` of the first `code` and ends after `CHAR_BACKWARD_SLASH`, before `;`. Put this exact line in a unit test.

`runGates` order (crash safety: write a marker before each side effect, see "Crash safety" in Idea.md section 5):
1. `m = store.get(key)`; missing: throw. Status other than `auditing`: return `skipped` with no side effects.
2. `wt = await ensureWorktree(repoDir, worktreesDir, key, m.commit, false)` (reuses the Hunter's worktree, never resets it).
3. Crash recovery: the marker file is `<worktreesDir>/<first 12 chars of key>.mutant-applied`. If it exists, a crash happened while the mutant was applied: restore the source with `git(wt.dir, ["checkout", m.commit, "--", m.file])`, then delete the marker.
4. Gate 1 `checkFiles(await changedFiles(wt), testDirs)`, then gate 2 `checkPatch(await diffPatch(wt))`.
5. Gates 3 and 5: run `testCommand` in the worktree on the original code with the new test. It must exit 0 within the timeout. (The full suite includes the new test, so this covers both "the new test passes" and "the full suite still passes".) Failure reason: `gate 3: suite fails on the original code` plus the last 15 lines of output.
6. Gate 4: write the marker, then write `applyMutant(original, m)` to `<wt.dir>/<m.file>`, run `testCommand`, then always restore the original file content (in `finally`) and delete the marker after restoring. A non-zero exit or a timeout means the mutant is killed: pass. Exit 0: reject with `gate 4: the new test does not kill the mutant`.
7. Any failed gate: `store.transition(key, "rejected", { reason })` where reason starts with `gate <n>: `, log `audit.rejected` (`mutant <key 8>: rejected (<reason>)`, data `{ key, gate, reason }`), return rejected. Commit nothing.
8. All passed: `commit = await commitAll(wt, "test: kill mutant <key 8> (<mutatorName> at <file>:<line>)")`, log `audit.gates_passed` (`mutant <key 8>: gates 1-5 passed`, data `{ key, commit }`), return `gates-passed`. Status stays `auditing`.

### 2. `test/auditor.test.ts`
Build a temp git repo per test (git identity via env, as in `test/worktree.test.ts`) with `src/a.js` exporting `function big(x) { return x > 10; }` and `test/base.test.js` that only checks `big(20) === true` (so the mutant `>` to `>=` survives it). Use `testCommand: [process.execPath, "--test", "test/"]`. Enqueue the mutant with the right line, columns, endLine, endColumn and replacement `x >= 10`, move it to `auditing` (queued, tested, survived, hunting, auditing), then create its worktree with `ensureWorktree` and write the "Hunter's" test into it. Cover:
- `checkFiles`: test-only passes; `src/a.js` fails gate 1; `test/package.json` and `test/.mocharc.json` fail; empty list fails.
- `checkPatch`: each forbidden added pattern; a removed `assert` line; a clean patch passes; the reason names the file.
- `applyMutant`: the picomatch line above; a multi-line range; null end and out-of-range throw.
- A killing test (`big(10) === false`): `gates-passed`, a commit on the mutant branch, status still `auditing`, `audit.gates_passed` logged.
- A test that does not kill (`big(20) === true` again in a new file): rejected at gate 4, status `rejected`, reason starts `gate 4:`, and `src/a.js` is back to the original content.
- A test that fails on the original code: rejected at gate 3.
- A diff that also edits `src/a.js`: rejected at gate 1, and the tests are never run (prove it, for example with a testCommand that writes a file when run).
- A `.only(` in the new test: rejected at gate 2.
- Crash recovery: leave the mutated `src/a.js` and the marker in place (as a SIGKILL during gate 4 would), then `runGates` restores the file, removes the marker and passes with a killing test.
- A mutant not in `auditing` returns `skipped`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function (one small function per gate), functions nested no more than 4 levels deep (move test helpers to top level), child processes only through execFile with an argument array. Build the gate 2 patterns as plain string checks or simple regexes (no nested quantifiers, Sonar flags slow regexes).
- Do not run git add, git commit or git push in this repo. (Git inside the temp test repos and worktrees is fine.) Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Create only: `src/agents/auditor.ts`, `test/auditor.test.ts`. No new npm dependencies. Do not change the store, worktree module, Hunter, workflow or `.env.example`. If you believe one needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/auditor.ts` at 85% lines or more.
- `git status --short` shows only the two files above.

## Verify (run these and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -20
- for i in 1 2 3; do node --test test/auditor.test.ts 2>&1 | grep -E "^# (pass|fail)"; done

Commit message (the orchestrator uses it; do not commit yourself): feat: auditor gates 1 to 5, deterministic

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
