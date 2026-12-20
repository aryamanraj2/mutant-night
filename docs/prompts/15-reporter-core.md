# Task 15: Reporter core: report data, the HTML morning report, the terminal summary

Context: the crew now runs a whole night: Saboteur, Hunter (Tirion), Auditor (6 gates), Insomnia kills and a time limit. Everything the night did is in two places: the SQLite store (`<runsDir>/state.db`, one row per mutant) and the hash-chained run log (`<runsDir>/events.jsonl`). Nothing turns that into a report yet. Idea.md section 5 ("Morning report") describes what the report must show. This task builds the data layer, the HTML page and the terminal summary. Task 17 adds Discord and a model-written summary later, so keep the data a plain JSON-serializable object.

Work in the worktree you were opened in (`~/mn-report15`), on branch `feat/reporter`. Do not switch branches. Run `npm ci` once before anything else.

Read first: `src/store/db.ts`, `src/log/runlog.ts` (`LogEvent`, `verifyFile`), `docs/Idea.md` section 5 ("Morning report", "Logs", "Mutant lifecycle").

## Events you can rely on (type: data fields)
- `scan.done` (agent saboteur): `{ file, commit, total, survived, killed, skipped, fromCache }` (the fake crew logs only `{ total, survived }`)
- `hunt.done`: `{ key, attempt, files }` (fake: `{ key }`); `hunt.stuck`: `{ key, reason }`; `hunt.retry`, `hunt.retry_attempt`, `hunt.orphan_killed`: `{ key, ... }`
- `audit.gates_passed`, `audit.pr_opened`: `{ key, ... }`; `audit.rejected`: `{ key, gate, reason }`; `audit.accepted`: `{ key, prUrl }` (fake: `{ key }`)
- `chaos.kill` (agent chaos): `{ kill, pid, afterMs }`; `crew.restarted`: `{ signal, code, restarts }`; `crew.started`; `crew.resumed`: `{ done, total, key, stage }`; `unit.indeterminate`: `{ key }`
- `watchdog.started`, `watchdog.done`, `watchdog.deadline`, `watchdog.stopped`, `watchdog.gave_up`
Unknown types must not break anything: they only appear in the timeline.

## Build

### 1. `src/store/db.ts`
Add one method to `Store`: `all(): Mutant[]`, every row ordered by `file`, `line`, `column`, `key`. Read only, no transaction needed. Add its test to `test/store.test.ts`.

### 2. `src/report/data.ts` (new, pure: no I/O except reading the events file)
```ts
export interface ReportMutant { key: string; short: string; file: string; line: number; column: number; mutatorName: string; replacement: string; status: MutantStatus; reason: string | null; prUrl: string | null; attempts: number }
export interface ReportData {
  generatedAt: string;                      // ISO, from opts.now
  target: { repo: string; file: string; commit: string } | null;   // from the mutants (first row), null when the store is empty
  window: { start: string | null; end: string | null };            // ts of the first and last event
  counts: Record<MutantStatus, number>;
  score: { before: number | null; after: number | null };          // percent, one decimal; null when nothing was tested
  scariest: (ReportMutant & { sentence: string; fixedAt: string | null }) | null;
  accepted: Array<ReportMutant & { at: string | null }>;           // at = ts of its audit.accepted event
  rejections: Array<{ key: string; short: string; gate: number; reason: string; at: string }>; // every audit.rejected event, in log order
  needsYou: ReportMutant[];                                        // status stuck
  night: { chaosKills: number; restarts: number; resumes: number; orphansKilled: number; repeatedSteps: number; ended: string | null };
  timeline: Array<{ ts: string; agent: string; type: string; message: string }>;
  log: { ok: boolean; events: number; head: string | null; error: string | null };
}
export interface ReportOptions { now?: () => Date; original?: (m: ReportMutant) => string | undefined }
export function buildReport(store: Store, eventsFile: string, opts?: ReportOptions): ReportData;
```
Rules:
- `short` is the first 8 chars of the key, as in the log messages.
- `score.before` = killed / (killed + every mutant that survived Stryker), where "survived Stryker" means status in survived, hunting, auditing, accepted, rejected, stuck. `score.after` = (killed + accepted) / the same total. Queued and tested rows do not count.
- `scariest`: pick accepted mutants first, then stuck, then rejected, then survived; inside a group the lowest `line`, then `column`. Its `sentence` is plain English, for example ``If anyone replaced `val && typeof val === 'object'` on line 7 of lib/picomatch.js with `false`, every test would still have passed.`` Use `opts.original(m)` for the original code when it returns a string, otherwise say ``If anyone changed line 7 of lib/picomatch.js (ConditionalExpression → `false`), ...``. Add `Tirion's new test catches it now (fixed at HH:MM).` for an accepted one, `Nobody has caught it yet.` otherwise. `fixedAt` is the ts of its `audit.accepted` event.
- `night.repeatedSteps`: for `hunt.done` and `audit.accepted`, count every event beyond the first per key. Report the real number; do not hide repeats.
- `night.ended`: the type of the last `watchdog.*` event among done, deadline, stopped, gave_up, or null.
- `log` comes from `verifyFile(eventsFile)`; a missing file gives `{ ok: false, events: 0, head: null, error: "no events file" }`. A broken chain is still reported, never thrown.

### 3. `src/report/html.ts` (new, pure)
`export function renderHtml(data: ReportData): string`: one self-contained page (inline CSS, no scripts, no external fonts or images), so it opens from disk and can be attached anywhere.
- Order: the scariest-survivor sentence as the headline; mutation score before → after; a counts row (survived, killed by new tests, stuck, rejected, still open); an Insomnia box (`Insomnia killed the crew N times. Steps repeated after restarts: M.`, plus restarts and orphaned Tirions killed); **Needs you** (stuck mutants with reason); Auditor rejections with gate and reason (these matter: the report must show what was refused, not only wins); accepted mutants with PR links; the timeline of the night (time `HH:MM` in UTC, agent, message); a footer with the log check (`Run log verified: N events, head <first 12 chars>` or the error) and `generatedAt`.
- Every string from the data goes through one `escapeHtml` function (exported, tested with `<script>`, quotes and `&`). PR links only when the URL starts with `https://github.com/`; otherwise print the text.
- Empty sections say so in one line (`Nothing stuck. Nothing needs you.`) rather than disappearing.
- Readable on a phone (max width, system font stack), light and dark via `prefers-color-scheme`. You decide the look, constrained by: no frameworks, no JS, under 60 KB for a 300-event night.

### 4. `src/report/terminal.ts` (new, pure)
`export function renderTerminal(data: ReportData): string`: at most 20 lines, no colour codes: headline sentence, score before → after, counts, Insomnia line, number needing you, number of rejections, the log check, and the path hint `open <runsDir>/morning-report.html` is printed by the bin, not here.

### 5. `bin/report.ts` (new)
`export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number>`, run when executed directly (same pattern as `bin/watchdog.ts`).
- Runs dir from `NIGHT_RUNS_DIR` (default `runs`). No `state.db` there: print `no state.db in <dir>` to stderr and return 2.
- `opts.original`: when `TARGET_DIR` is set, read the original code of the mutant's range with `execFile("git", ["-C", TARGET_DIR, "show", "<commit>:<file>"])` (argument array, no shell), cut lines `line..endLine` / columns. Any failure returns undefined.
- Writes `<runsDir>/morning-report.html` atomically (tmp file, then rename), prints `renderTerminal` and then `open <path>` to stdout, returns 0.
- It only reads the store and the log, so it is safe to run while a crew is running. Do not append to the run log in this task.

### 6. Tests
- `test/report-data.test.ts`: build a store and an events file by hand (use `openStore` and `openRunLog` in a temp dir, mutants moved through legal transitions). Cover: empty store and missing events file; score maths (including null); scariest ordering across groups and both sentence forms; rejections listed in log order including a mutant later accepted; `repeatedSteps` counts a duplicated `hunt.done`; chaos/restart/resume/orphan counts; `night.ended`; a tampered events file gives `log.ok === false` without throwing; an unknown event type lands in the timeline.
- `test/report-html.test.ts`: escaping (a reason containing `<script>alert(1)</script>` comes out escaped); a non-GitHub PR URL is not a link; empty sections print their one-liners; the headline sentence and the Insomnia numbers appear.
- `test/report-terminal.test.ts`: at most 20 lines; contains score and kills.
- `test/report-bin.test.ts`: `main` against a temp runs dir with a fake crew run: run `bin/night-shift.ts --seed-fake 5` as a child (`FAKE_STEP_MS=0`, its own `NIGHT_RUNS_DIR`), then `main([], { NIGHT_RUNS_DIR })` returns 0, the HTML file exists and contains `5` accepted, and no `.tmp` file is left. Missing `state.db` returns 2. `TARGET_DIR` pointing at a temp git repo makes the sentence quote the original code (set git author and committer through env for every git call).

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. This task needs no Omega import.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync; this task adds no new variable).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function (split the HTML into one small function per section), functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Tests set their own git identity through env (author and committer) for every git call; CI has no global git config.
- Never work around a type error with a cast or a variable. No new dependencies.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/store/db.ts`, `test/store.test.ts`, `src/report/data.ts`, `src/report/html.ts`, `src/report/terminal.ts`, `bin/report.ts`, `test/report-data.test.ts`, `test/report-html.test.ts`, `test/report-terminal.test.ts`, `test/report-bin.test.ts`. Do not change the workflow, the agents, the watchdog or the run log. If one needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with each file in `src/report/` and `bin/report.ts` at 90% lines or more.
- `NIGHT_RUNS_DIR=<tmp> node bin/night-shift.ts --seed-fake 20 && NIGHT_RUNS_DIR=<tmp> node bin/report.ts` writes the HTML and prints the summary.

## Verify (run each from `~/mn-report15` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-15-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-15-test.log
- npm run coverage > /tmp/mn-15-cov.log 2>&1; echo "exit=$?"; grep -E "All files|report|db.ts" /tmp/mn-15-cov.log
- R=$(mktemp -d); NIGHT_RUNS_DIR=$R node bin/night-shift.ts --seed-fake 20 > /dev/null; NIGHT_RUNS_DIR=$R node bin/report.ts; echo "exit=$?"; ls -la $R/morning-report.html; wc -c $R/morning-report.html

Commit message (the orchestrator uses it; do not commit yourself): feat: reporter builds the morning report from the store and the run log

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
