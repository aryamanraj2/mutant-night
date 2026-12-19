# Task 07: Saboteur, real StrykerJS report into the store

Context: the store (`src/store/db.ts`), run log (`src/log/runlog.ts`) and crash-safe workflow with fake agents are merged. This task builds the real Saboteur from docs/Idea.md section 5 ("The agents", "Mutant lifecycle"): run StrykerJS inside a target fork for one file, parse the JSON report, and store every mutant with its outcome. It is not wired into the workflow yet (a later task does that). The Auditor will later re-apply a mutant to prove a new test kills it, so the store must also keep where each mutant ends.

Work in the worktree you were opened in, on branch `feat/saboteur` (already created from main). Do not switch branches.

## Build

### 1. `src/store/db.ts` (small change)
- `MutantInput` gets two optional fields: `endLine?: number; endColumn?: number;`. `Mutant` returns them as `endLine: number | null; endColumn: number | null`.
- Add nullable columns `end_line INTEGER, end_col INTEGER` to the `mutants` table and store them in `enqueue`.
- `mutantKey()` must not change: it still hashes only repo, commit, file, line, column, mutatorName, replacement. Add a test that the key of a fixed input equals the value it has today (compute it on main before you change anything and hard-code it in the test).

### 2. `src/agents/saboteur.ts`
```ts
import type { MutantInput, Store } from "../store/db.ts";
import type { RunLog } from "../log/runlog.ts";

export type Outcome = "killed" | "survived";
export interface ParsedMutant { input: MutantInput; outcome: Outcome }

/** Parse a StrykerJS JSON report (mutation-testing-report-schema 1.x). Throws Error with a clear message on a bad shape. */
export function parseReport(report: unknown, repo: string, commit: string): { mutants: ParsedMutant[]; skipped: number };

export interface SaboteurOptions {
  targetDir: string;      // the target fork checkout, e.g. a clone of aryamanraj2/picomatch
  repo: string;           // "aryamanraj2/picomatch"
  file: string;           // file to mutate, relative to targetDir, e.g. "lib/scan.js"
  command: string[];      // Stryker command, run with cwd targetDir; default ["npx", "stryker", "run", "--mutate", file]
  reportPath: string;     // report path relative to targetDir; default "reports/mutation/mutation.json"
  runsDir: string;        // where the report cache lives (NIGHT_RUNS_DIR)
  timeoutMs: number;      // kill Stryker after this long; default 15 minutes
}
export interface SaboteurResult { commit: string; total: number; survived: number; killed: number; skipped: number; fromCache: boolean }

export async function runSaboteur(store: Store, log: RunLog, opts: SaboteurOptions): Promise<SaboteurResult>;
```
Report shape (real example from picomatch, Stryker 8.7):
```json
{ "schemaVersion": "1.0", "files": { "lib/scan.js": { "language": "javascript", "source": "...", "mutants": [
  { "id": "1", "mutatorName": "ConditionalExpression", "replacement": "true", "status": "Survived",
    "location": { "start": { "line": 23, "column": 10 }, "end": { "line": 23, "column": 69 } } } ] } } }
```
Lines and columns are 1-based. Mapping: `Survived` and `NoCoverage` become `survived`; `Killed` and `Timeout` become `killed`; every other status (`CompileError`, `RuntimeError`, `Ignored`, `Pending`) is counted in `skipped` and not stored. A missing `replacement` becomes `""`. `file` in `MutantInput` is the report's file key.

`runSaboteur` steps, in this order:
1. `commit` = `git rev-parse HEAD` in `targetDir`.
2. Cache file: `<runsDir>/saboteur/<repo with / replaced by __>-<first 12 chars of commit>-<file with / replaced by __>.json`. If it exists, read the report from it and set `fromCache: true` (a crash after Stryker finished must not run Stryker again).
3. Otherwise run `command` with `execFile` (never `exec`, never `shell: true`), cwd `targetDir`, the timeout, and a large `maxBuffer`. A non-zero exit throws an Error naming the exit code and the last 20 lines of stderr. Then read `<targetDir>/<reportPath>` and write it to the cache atomically (write `<cache>.tmp`, then rename).
4. Ingest: for each parsed mutant, `store.enqueue(input)`; if its status is `queued`, transition to `tested`; if it is then `tested`, transition to its outcome. Mutants already past `tested` are left alone, so ingesting twice is harmless.
5. Log once: `log.append("saboteur", "scan.done", "<file>: <total> mutants, <survived> survived", { file, commit, total, survived, killed, skipped, fromCache })`. `total` counts stored mutants only.

### 3. `bin/saboteur.ts`
A small CLI for a manual run on a real fork: `node bin/saboteur.ts --target <dir> --repo <owner/name> --file <path>`, optional `--report <path>`. Uses `node:util` `parseArgs`, opens the store and run log in `NIGHT_RUNS_DIR` (default `runs`) the same way `bin/night-shift.ts` does, prints the result as one JSON line, exits 0. Bad or missing args: print usage to stderr, exit 2. Export a `main(argv: string[], env: NodeJS.ProcessEnv): Promise<number>` so tests can call it without spawning, and only run it when the file is the entry point (follow how `bin/night-shift.ts` does this).

### 4. Tests
- `test/fixtures/stryker-report.json`: a hand-written report with one file and 7 mutants, one each of Survived, NoCoverage, Killed, Timeout, CompileError, Ignored, and one Survived with no `replacement`.
- `test/fixtures/fake-stryker.ts`: a script that copies the fixture to the report path in its cwd (path given as argv), or exits 3 with a stderr message when `FAKE_STRYKER_FAIL=1`.
- `test/saboteur.test.ts` covers: the mapping and skipped count; end positions stored; bad report shapes throw (not an object, no `files`, mutant without `location`); a full run against a temp git repo (`git init` + one commit inside `fs.mkdtempSync`; pass `-c user.name=test -c user.email=test@example.invalid` to git, CI has no git identity) using `command: [process.execPath, <fake-stryker path>, <report path>]`; a second run uses the cache and does not call the command (prove it, for example by making the command fail the second time); ingesting twice leaves counts unchanged and each key's history has exactly 2 transitions; a failing command rejects with the exit code in the message; the CLI exits 2 on missing args and 0 on a good run.
- `test/store.test.ts`: the new end-position and fixed-key tests.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (move test helpers to top level), and child processes only through execFile/spawn with an argument array.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Create or change only these files: `src/store/db.ts`, `test/store.test.ts`, `src/agents/saboteur.ts`, `bin/saboteur.ts`, `test/saboteur.test.ts`, `test/fixtures/stryker-report.json`, `test/fixtures/fake-stryker.ts`. No new npm dependencies (Stryker is installed in the target fork, never here). Do not touch `.env.example`, the workflow or the fake agents. If you believe another file needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/saboteur.ts` at 85% lines or more.
- Existing store tests still pass unchanged, apart from the added ones.
- `git status --short` shows only the files above.

## Verify (run these and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -18
- D=$(mktemp -d); NIGHT_RUNS_DIR=$D node bin/saboteur.ts; echo "exit=$?"

Commit message (the orchestrator uses it; do not commit yourself): feat: saboteur ingests StrykerJS reports into the store

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
