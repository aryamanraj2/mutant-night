# Task 12: Wire the real Saboteur, Hunter and Auditor into the crew

Context: merged on main: store, run log, the Omega unit workflow `src/workflow/night.ts` (tool steps `hunt` then `audit`, atomic checkpoints, durable tool journal), `bin/night-shift.ts`, the watchdog, and the real agents: Saboteur (`runSaboteur` in `src/agents/saboteur.ts`), Hunter (`hunt` in `src/agents/hunter.ts`), Auditor gates 1 to 5 (`runGates` in `src/agents/auditor.ts`). The workflow still calls the fake agents in `src/agents/fake.ts`. This task lets the crew run the real agents on the picomatch fork, configured from env, while the fakes stay available for tests. See docs/Idea.md section 5 ("Crash safety").

Gate 6 (PR on the fork + SonarQube gate, task 11) is being built in parallel. Until it lands, the real `audit` tool calls `runGates`, so a mutant that passes gates 1 to 5 stays `auditing`. That is why this task adds `--max-units`: without it, the crew would pick the same `auditing` mutant again forever. A later small task swaps `runGates` for task 11's `audit`.

Work in the worktree you were opened in (`~/mn-wire`), on branch `feat/wire`. Do not switch branches. Run `npm ci` once before anything else.

## Build

### 1. `src/workflow/night.ts`
- Replace `fake: FakeOptions` in `CrewDeps` with `agents: UnitAgents`:
  ```ts
  export interface UnitAgents {
    hunt(key: string): Promise<unknown>;   // result must be JSON-serializable
    audit(key: string): Promise<unknown>;
  }
  ```
  The `hunt` and `audit` tools call `deps.agents.hunt(key)` and `deps.agents.audit(key)`. Update the tool descriptions (no longer "Fake").
- `runCrew(deps, opts: { maxUnits?: number } = {})`: stop after `maxUnits` units have run in this process (unset: until the queue is empty).
- Reconcile path in `runUnit` (step in flight at the crash): **stop calling `store.bumpAttempts`**. `attempts` belongs to the Hunter: it picks the Tirion session id from it (`mn-<key 12>-a<attempts>` with `--resume-existing`), so a crash must not spend an attempt or start a new Tirion session. Instead give the retry its own journal run id: `${key}:${attempts}:r${Date.now()}`. Keep the `unit.indeterminate` log line.

### 2. `src/agents/fake.ts`
Add `export function fakeAgents(store: Store, log: RunLog, opts: FakeOptions): UnitAgents` that wraps `fakeHunt` and `fakeAudit`. Import the `UnitAgents` type from the workflow module (type-only import).

### 3. `src/agents/real.ts` (new)
```ts
export interface RealConfig {
  targetDir: string;          // TARGET_DIR, required, must be an absolute path to an existing directory
  repo: string;               // TARGET_REPO, required, "owner/name"
  file: string;               // TARGET_FILE, required, e.g. "lib/scan.js"
  testCommand: string[];      // TARGET_TEST_COMMAND, required, split on whitespace, e.g. "npx mocha --reporter dot"
  strykerCommand?: string[];  // STRYKER_COMMAND, optional, split on whitespace (unset: the Saboteur's default)
  worktreesDir: string;       // NIGHT_WORKTREES_DIR, default <runsDir>/worktrees
  tirion: string[];           // TIRION_COMMAND, default "tirion", split on whitespace
  providerProfile?: string;   // TIRION_PROVIDER_PROFILE
  baseModel?: string;         // TIRION_BASE_MODEL
  tirionTimeoutSec: number;   // TIRION_TIMEOUT_SEC, default 600
  maxAttempts: number;        // HUNT_MAX_ATTEMPTS, default 3
  testTimeoutMs: number;      // AUDIT_TEST_TIMEOUT_MS, default 300000
}

/** Returns the config, or a list of problems (each names the env var). Pure function. */
export function realConfigFromEnv(env: NodeJS.ProcessEnv, runsDir: string): { ok: true; config: RealConfig } | { ok: false; errors: string[] };

/** HunterDeps and AuditorDeps built from the config. Hunter backoff: { baseMs: 30_000, capMs: 900_000, maxRetries: 10 }. The Hunter gets testCommand joined with spaces; the Auditor gets the array. */
export function realAgents(store: Store, log: RunLog, config: RealConfig): UnitAgents;
```
`realAgents(...).hunt(key)` calls `hunt(hunterDeps, key)`; `.audit(key)` calls `runGates(auditorDeps, key)`. Numbers that are not positive integers are errors, not silently defaulted.

### 4. `bin/night-shift.ts`
- CLI with `node:util` `parseArgs` (strict): `night-shift [--seed-fake <n>] [--real] [--max-units <n>]`. `--seed-fake` with `--real`, unknown flags, or a bad number: print usage, return 2.
- Without `--real`: today's behaviour with `fakeAgents` (FAKE_STEP_MS), so the watchdog tests keep passing.
- With `--real`: `realConfigFromEnv`; on errors print each one and return 2. Then `runSaboteur(store, log, { targetDir, repo, file, command: strykerCommand, runsDir })` (it reuses its report cache, so a restart does not re-run Stryker), then `runCrew` with `realAgents` and `maxUnits`.
- The watchdog passes its argv to the crew unchanged, so `bin/watchdog.ts --real --max-units 1` must work with no watchdog change.

### 5. `.env.example`
Replace `TARGET_REPOS=...` with the single-target vars and replace `TIRION_WORKER_PROFILE=bedrock` with `TIRION_PROVIDER_PROFILE` / `TIRION_BASE_MODEL`. Add each new var with a one-line comment. Example values: `TARGET_DIR=/absolute/path/to/nightshift-targets/picomatch`, `TARGET_REPO=aryamanraj2/picomatch`, `TARGET_FILE=lib/scan.js`, `TARGET_TEST_COMMAND=npx mocha --reporter dot`, `TIRION_PROVIDER_PROFILE=claude-plan`, `TIRION_BASE_MODEL=claude-sonnet-5-5` (comment: the saved default profile is broken, always set both; the overnight run switches the profile to Bedrock), plus the optional ones with their defaults.

### 6. `test/fixtures/fake-tirion.ts`
Nothing to change unless you need a new mode; if you add one, keep the existing modes as they are.

### 7. Tests
- `test/night.test.ts`: switch to `fakeAgents`; add `maxUnits: 2` on 5 seeded units finishes exactly 2 and leaves 3 unfinished. The existing SIGKILL test must still pass.
- `test/night-shift.test.ts`: CLI cases (`--seed-fake` with `--real` is 2, `--max-units 0` is 2, unknown flag is 2, `--real` with missing env vars is 2 and prints the var names).
- `test/real.test.ts`: `realConfigFromEnv` happy path, defaults, each required var missing, relative TARGET_DIR, non-numeric and zero numbers, whitespace splitting.
- `test/real-crew.test.ts` (new, the important one): an end-to-end run of `bin/night-shift.ts --real --max-units 1` as a child process against a temp target repo:
  - Temp git repo (git identity via env, as in `test/auditor.test.ts`) with `lib/scan.js` = the `source` of `lib/scan.js` from `test/fixtures/stryker-report.json`, committed.
  - Env: `NIGHT_RUNS_DIR` = temp runs dir, `TARGET_DIR`, `TARGET_REPO=fake/picomatch`, `TARGET_FILE=lib/scan.js`, `STRYKER_COMMAND="<node> <fake-stryker.ts> reports/mutation/mutation.json"`, `TIRION_COMMAND="<node> <fake-tirion.ts>"` with `FAKE_TIRION_MODE=write` and `FAKE_TIRION_STATE` in the temp dir, `TARGET_TEST_COMMAND="<node> <suite.js>"` where `suite.js` is a small script the test writes into the temp dir: it creates a `suite-started` file next to itself, waits 1.5 s, and exits 0.
  - Run once to completion: exit 0, the first survived mutant ends `rejected` with a reason starting `gate 4:` (the fake test kills nothing), fake Tirion was called once.
  - Crash case (fresh temp dirs): spawn the crew, wait until the store shows the unit in `auditing` and `suite-started` exists (wait on the store status, not only on log events), SIGKILL it, run it again to completion. Assert: fake Tirion was called exactly once over both runs (the finished Tirion call was not repeated), the mutant's `attempts` is 1, it ends `rejected` with `gate 4:`, the log has `crew.resumed` with `stage: auditing`, and `verifyFile(<runs>/events.jsonl).ok` is true.
  - Give this file `{ timeout: 120_000 }` per test.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used.
- Never run the real `tirion`, Stryker or the picomatch fork from tests. Tests use the fixtures.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. (Git inside temp test repos is fine.) Leave all changes uncommitted.

Create or change only: `src/workflow/night.ts`, `src/agents/fake.ts`, `src/agents/real.ts`, `bin/night-shift.ts`, `.env.example`, `test/night.test.ts`, `test/night-shift.test.ts`, `test/real.test.ts`, `test/real-crew.test.ts`, and `test/fixtures/fake-tirion.ts` only if needed. Do not change the store, the Hunter, the Auditor, the Saboteur, the worktree module or the watchdog. If one needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/real.ts` and `src/workflow/night.ts` at 85% lines or more.
- `node --test --test-timeout=120000 test/real-crew.test.ts test/night.test.ts test/watchdog.test.ts` passes 3 times in a row.
- `git status --short` shows only files from the list above.

## Verify (run each from `~/mn-wire` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-wire-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-wire-test.log
- npm run coverage > /tmp/mn-wire-cov.log 2>&1; echo "exit=$?"; grep -E "All files|night.ts|real.ts|night-shift" /tmp/mn-wire-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/real-crew.test.ts test/night.test.ts test/watchdog.test.ts > /tmp/mn-wire-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-wire-$i.log; done
- pgrep -lf "fake-tirion|suite.js" || echo "no leftover processes"

Commit message (the orchestrator uses it; do not commit yourself): feat: crew runs the real saboteur, hunter and auditor

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
