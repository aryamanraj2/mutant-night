# Task 05: Omega workflow per unit, fake agents, bin/night-shift.ts, crash and resume

Context: `src/store/db.ts` (task 03) holds mutant state and `src/log/runlog.ts` (task 04) is the hash-chained log. This task wires them into the crew process: one Omega workflow run moves one surviving mutant through Hunter, then Auditor. The agents are fakes today (real Saboteur, Hunter and Auditor come Sunday), but the crash safety is real and is what Future AGI judges. Spec: docs/Idea.md section 5 ("Crash safety", "Mutant lifecycle", "Logs") and section 6. Reference recipe (already checked against our installed 1.4.0 packages): https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow. Its imports say `@omega/core`; we import the same names from `@future-agi/omega-core` (all of them are exported from the package root, including `SqliteOmegaDurableTaskJournalStore` and `toolJournalSource`).

Work on a new branch: `git checkout -b feat/workflow` from an up-to-date `main` (branch creation is allowed; commits are not).

## Build

### 1. `src/agents/fake.ts`
Fake agents. Each is a plain async function the workflow wraps as an Omega tool. Every status change goes through `store.transition` (one SQLite transaction each) and is written **before** the side effect that follows it.

```ts
import type { Store, Mutant } from "../store/db.ts";
import type { RunLog } from "../log/runlog.ts";

export interface FakeOptions { stepMs: number }   // sleep inside each fake agent, to give tests a window to SIGKILL

export function fakeMutantInput(i: number): MutantInput;
// { repo: "fake/repo", commit: "fake", file: "src/fake.js", line: i, column: 1, mutatorName: "FakeMutator", replacement: "x" }

export function seedFakeMutants(store: Store, log: RunLog, n: number): void;
// Fake Saboteur. For i = 1..n: enqueue (INSERT OR IGNORE, already idempotent), then queued -> tested -> survived,
// doing only the transitions still missing for that row. Logs ONE event at the end:
// agent "saboteur", type "scan.done", message "fake scan: <n> mutants, <n> survived", data { total: n, survived: n }.
// Calling it twice with the same n changes nothing in the store (it still logs).

export async function fakeHunt(store: Store, log: RunLog, key: string, opts: FakeOptions): Promise<{ key: string; sessionId: string }>;
// Status survived: transition to hunting FIRST, then sleep stepMs, then log agent "hunter", type "hunt.done",
//   message "mutant <line>: fake test written", data { key }, then return { key, sessionId: "fake-" + key.slice(0, 8) }.
// Status hunting (a retry after a crash): no transition, sleep, log, return the same result.
// Status auditing or terminal: no sleep, no log, return the same result (the hunt already happened).

export async function fakeAudit(store: Store, log: RunLog, key: string, opts: FakeOptions): Promise<{ key: string; verdict: "accepted" }>;
// Status hunting: transition to auditing FIRST, then sleep stepMs, then transition auditing -> accepted,
//   then log agent "auditor", type "audit.accepted", message "mutant <line>: accepted (fake gates)", data { key }.
// Status auditing (retry): sleep, transition to accepted, log.
// Status accepted: return without doing anything.
```

### 2. `src/workflow/night.ts`
```ts
export const WORKFLOW_ID = "night-unit";

export interface CrewDeps { store: Store; log: RunLog; runsDir: string; fake: FakeOptions }

export function unitWorkflow(): /* the .workflow of defineWorkflow(...) */;
// defineWorkflow({ id: WORKFLOW_ID, name: "Night unit", steps: [
//   inputStep(),
//   toolStep("hunt",  "hunt",  { arguments: { key: "{{input.key}}" } }),
//   toolStep("audit", "audit", { arguments: { key: "{{input.key}}" } }),
//   outputStep("final", { inputFrom: "nodes.audit.content" }) ] }).workflow

export function checkpointPath(runsDir: string, key: string): string;   // <runsDir>/checkpoints/<key>.json

export function checkpointSaver(runsDir: string, key: string): (event: { kind: string; workflowRunId?: string; checkpoint?: unknown }) => void;
// Like recipe 39: on "workflow.checkpointed" only, write JSON { workflowRunId, checkpoint } to <path>.tmp,
// fsync it, then renameSync over <path>. mkdir the checkpoints dir (recursive) if missing. Ignore other events.

export async function runUnit(deps: CrewDeps, key: string, journalStore: SqliteOmegaDurableTaskJournalStore): Promise<void>;
// Builds a ToolRegistry with two tools (tool({ name: "hunt" | "audit", inputSchema: { key: "string" }, execute }))
// that call fakeHunt / fakeAudit, an OmegaRuntime({ tools, providers: new ProviderRegistry() }) (no models: no agent
// steps), and an AgentWorkflowRunner({ runtime, onEvent: checkpointSaver(...), journal: { store: journalStore, runId } }).
// runId is `${key}:${mutant.attempts}` so each attempt has its own journal scope.
// If checkpointPath exists: runner.resume(unitWorkflow(), { input: { key } }, { checkpoint }) with the saved checkpoint.
// Else: runner.run(unitWorkflow(), { input: { key } }).
// Indeterminate step: Omega docs say a SIGKILL during a journaled tool call makes the resume stop fail-closed with an
// indeterminate-step error (grep node_modules/@future-agi/omega-core/dist for "indeterminate" to find its exact shape).
// Our tools are idempotent through the SQLite status, so reconcile like this: catch ONLY that error, store.bumpAttempts(key),
// log agent "system", type "unit.indeterminate", message "mutant <line>: tool step was in flight at the crash, retrying it", data { key },
// then resume again from the same saved checkpoint with the new runId. Any other error propagates.
// If you find that 1.4.0 does not raise such an error for tool nodes, keep the code path out (no dead code) and say so in your report.

export async function runCrew(deps: CrewDeps): Promise<{ finished: number }>;
// Opens the journal ONCE: await SqliteOmegaDurableTaskJournalStore.open(path.join(runsDir, "journal.db")).
// On start, logs exactly one of:
//   nothing done yet and nothing in flight: agent "system", type "crew.started", message "crew started: <total> mutants to hunt"
//   otherwise: agent "system", type "crew.resumed",
//     message "picked up again from mutant <done + 1> of <total> (stage: <status of store.nextUnfinished()>)", data { done, total, key, stage }
//   where done = accepted + rejected + stuck and total = all rows minus killed (use countByStatus()).
// Then loops: while (store.nextUnfinished()) runUnit(...). Each unit logs agent "system", type "unit.started",
// message "mutant <line>: start (stage: <status>)" before running. Returns how many units it finished in this process.
// Before running anything, asserts toolJournalSource(runner) === "explicit" for the first runner it builds (throw if not):
// that is our guard against OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT.
```

### 3. `bin/night-shift.ts`
```ts
export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number>;
```
- runsDir = `env.NIGHT_RUNS_DIR ?? "runs"`. stepMs = `Number(env.FAKE_STEP_MS ?? "0")`.
- Opens the store at `<runsDir>/state.db` and the run log at `runsDir` (mkdir recursive first).
- `--seed-fake <n>` (only flag for now): calls `seedFakeMutants` before the crew runs. Bad or missing n: print `usage: night-shift [--seed-fake <n>]` to stderr, return 2.
- Runs `runCrew`, logs agent "system", type "crew.done", message "queue empty: <finished> finished in this run", closes store and log, returns 0.
- Executed directly (same `process.argv[1] === fileURLToPath(import.meta.url)` guard as bin/verify-log.ts): `process.exitCode = await main(process.argv.slice(2), process.env)`.

### 4. `.env.example`: add, under a new `# Crew` heading: `NIGHT_RUNS_DIR=runs` and `FAKE_STEP_MS=0` (with a one-line comment each).
### 5. `.gitignore`: add `runs/journal.db` and `runs/journal.db-*`.

### 6. Tests (each test in its own `fs.mkdtempSync(path.join(os.tmpdir(), "mn-"))` dir, removed after)
`test/fake-agents.test.ts`:
- `seedFakeMutants` twice with n = 3: 3 rows, all `survived`, history shows queued->tested->survived once each.
- `fakeHunt` from survived: status becomes hunting, one `hunt.done` event. Called again (hunting): no new transition, one more event. From auditing: no event.
- `fakeAudit` from hunting: ends accepted with transitions hunting->auditing->accepted. Called again: no change, no event.
- Order check: make `log.append` (a stub RunLog) read the store status when the hunt event is logged and assert it is already `hunting`.

`test/night.test.ts`:
- `checkpointSaver` writes the file atomically: after one checkpointed event the file parses, no `.tmp` is left behind, and a non-checkpoint event writes nothing.
- In process: seed 3, `runCrew` finishes 3, all `accepted`, each key has exactly one `hunt.done` and one `audit.accepted`, the log has `crew.started`, and `verifyFile(<dir>/events.jsonl)` is OK. Also install a `process.on("warning")` listener during the run and assert no warning has code `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`.
- **Crash and resume (the important one):** spawn `process.execPath bin/night-shift.ts --seed-fake 3` with `NIGHT_RUNS_DIR=<tmp>` and `FAKE_STEP_MS=1500`. Poll `<tmp>/events.jsonl` every 25 ms until the FIRST mutant has a `hunt.done` event (its audit is now sleeping), then `child.kill("SIGKILL")` and wait for exit (fail after 30 s). Then run `main([], env)` in process with `FAKE_STEP_MS=0`. Assert: exit 0; all 3 `accepted`; every key has exactly ONE `hunt.done` (the hunt was not repeated) and one `audit.accepted`; a `crew.resumed` event says `picked up again from mutant 1 of 3 (stage: auditing)`; `verifyFile` is OK (the torn-tail recovery from task 04 may add a `log.torn_tail_dropped` event, which is fine).

`test/night-shift.test.ts`:
- `main(["--seed-fake"], env)` and `main(["--seed-fake", "x"], env)` return 2.
- `main(["--seed-fake", "2"], env)` returns 0, 2 accepted, last event `crew.done`.

## Interfaces you must match

From `src/store/db.ts` (do not change it): `openStore(path): Store` with `enqueue`, `get`, `transition(key, to, patch?)`, `bumpAttempts(key)`, `nextUnfinished()`, `countByStatus()`, `history(key)`, `close()`. Legal transitions: queued->tested, tested->killed|survived, survived->hunting, hunting->auditing|stuck, auditing->accepted|rejected. `transition` throws `IllegalTransitionError` otherwise.
From `src/log/runlog.ts` (do not change it): `openRunLog(dir, opts?): RunLog` with `append(agent, type, message, data?)`, `headHash()`, `close()`; `verifyFile(path): VerifyResult`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected; avoid the usual smells by hand (no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Only create or change: `src/agents/fake.ts`, `src/workflow/night.ts`, `bin/night-shift.ts`, `test/fake-agents.test.ts`, `test/night.test.ts`, `test/night-shift.test.ts`, `.env.example`, `.gitignore`. No new npm dependencies.

## Done when
- `npm run typecheck`, `npm test`, `npm run coverage` pass; each new file at 85% lines or more.
- The crash-and-resume test passes 3 runs in a row (`for i in 1 2 3; do node --test test/night.test.ts || break; done`).
- `NIGHT_RUNS_DIR=$(mktemp -d) node bin/night-shift.ts --seed-fake 5` exits 0 and prints no `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning.
- `git status --short` shows only the files listed above.

## Verify (run and paste the output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -15
- for i in 1 2 3; do node --test test/night.test.ts 2>&1 | grep -E "^# (pass|fail)"; done
- D=$(mktemp -d); NIGHT_RUNS_DIR=$D node bin/night-shift.ts --seed-fake 5; echo "exit=$?"; cat $D/night-shift.log; node bin/verify-log.ts $D/events.jsonl

Commit message (orchestrator uses it; do not commit yourself): feat: crash-safe Omega unit workflow with fake agents and night-shift entry

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube issues you avoided or could not check, (5) anything you were unsure about, and specifically whether the indeterminate-step error happened in the crash test and how runUnit handled it.
