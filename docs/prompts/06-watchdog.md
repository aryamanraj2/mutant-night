# Task 06: watchdog that restarts the crew, plus a 20-unit double-SIGKILL integration test

Context: task 05 is merged. `bin/night-shift.ts` runs the crew: it resumes from SQLite and the checkpoints and exits 0 when the queue is empty. This task adds the outer process from docs/Idea.md section 5 (architecture diagram, "Crash safety"). The watchdog spawns the crew, restarts it whenever it dies, and logs every restart in the hash-chained run log. On Monday a chaos agent will SIGKILL the crew at random. This test plays that role now and kills the crew twice, which is the proof Future AGI judges.

Work on a new branch: `git checkout main && git pull && git checkout -b feat/watchdog` (creating the branch is allowed; commits are not).

## Build

### 1. `bin/watchdog.ts`
```ts
import type { ChildProcess } from "node:child_process";

export interface WatchdogOptions {
  runsDir: string;                 // same dir the crew uses (NIGHT_RUNS_DIR)
  crewArgs: string[];              // passed to bin/night-shift.ts unchanged on every spawn, e.g. ["--seed-fake", "20"]
  env: NodeJS.ProcessEnv;          // env for the crew; NIGHT_RUNS_DIR is forced to runsDir
  restartMs: number;               // wait before each restart
  maxRestarts: number;             // give up after this many restarts
  onSpawn?: (child: ChildProcess) => void;   // test hook, called right after each spawn
}

export async function runWatchdog(opts: WatchdogOptions): Promise<number>;
export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number>;
```
`runWatchdog` behaviour:
- Crew path: `fileURLToPath(new URL("./night-shift.ts", import.meta.url))`, so the watchdog works from any cwd. Spawn it with `spawn(process.execPath, [crewPath, ...crewArgs], { env: { ...env, NIGHT_RUNS_DIR: runsDir }, stdio: "inherit" })`.
- The watchdog writes to the run log **only while no crew is running**. Two writers on one hash chain would break it. For each write: `openRunLog(runsDir)`, `append`, `close`. Never keep the log open across a spawn.
- Before the first spawn, log agent "watchdog", type "watchdog.started", message "watchdog started: crew <crewArgs joined by space>", data { crewArgs }.
- Wait for the crew's `exit` event (code, signal). Then:
  - code 0: the queue is empty. Log type "watchdog.done", message "crew finished after <restarts> restarts", data { restarts }, and return 0.
  - code 2: usage error. Restarting will not help. Log type "watchdog.bad_args", message "crew rejected its arguments, not restarting", and return 2.
  - anything else (a signal, or another non-zero code): if `restarts === maxRestarts`, log type "watchdog.gave_up", message "crew died <restarts + 1> times, giving up", data { restarts }, and return 1. Otherwise increment restarts, log type "crew.restarted", message "crew died (<signal ?? "exit " + code>), restart <restarts> of <maxRestarts>", data { signal, code, restarts }, sleep restartMs, and spawn again.
- Write it as a loop, not recursion. Keep cognitive complexity under 15: move the exit-code decision into a small helper if needed.

`main` behaviour:
- runsDir = `env.NIGHT_RUNS_DIR ?? "runs"` (mkdir recursive). restartMs = `Number(env.WATCHDOG_RESTART_MS ?? "2000")`. maxRestarts = `Number(env.WATCHDOG_MAX_RESTARTS ?? "100")`. If either is not a finite integer >= 0, print `usage: WATCHDOG_RESTART_MS and WATCHDOG_MAX_RESTARTS must be integers >= 0` to stderr and return 2.
- `crewArgs = argv`, passed through unchanged (night-shift validates them).
- Return `runWatchdog(...)`.
- When run directly, use the same guard as bin/night-shift.ts: `process.exitCode = await main(process.argv.slice(2), process.env)`.

### 2. `.env.example`: under the `# Crew` heading add `WATCHDOG_RESTART_MS=2000` and `WATCHDOG_MAX_RESTARTS=100`, with a one-line comment each.

### 3. `test/watchdog.test.ts`
Each test uses its own `fs.mkdtempSync(path.join(os.tmpdir(), "mn-"))` dir and removes it afterwards. Call `runWatchdog` / `main` **in process**, so c8 covers them. The crew runs as a real child process.

- **Two SIGKILLs, 20 units (the important one)**, `{ timeout: 120_000 }`: `runWatchdog({ runsDir: dir, crewArgs: ["--seed-fake", "20"], env: { ...process.env, FAKE_STEP_MS: "150" }, restartMs: 200, maxRestarts: 5, onSpawn: c => { current = c } })`. Do not await it yet. In parallel, a killer loop polls every 25 ms:
  - Kill 1: wait until at least 5 `audit.accepted` events exist, then until the next unit is mid-audit: one more `hunt.done` than `audit.accepted`, **and** `store.nextUnfinished()?.status === "auditing"` (open the store read-only per poll and close it again, like `firstUnitIsAuditing` in test/night.test.ts; this avoids the race fixed in task 05). Record `acceptedBeforeKill1`, then `current.kill("SIGKILL")`.
  - Kill 2: the same, after at least 12 `audit.accepted` events, and only once a newer child than the first one has been spawned.
  - Fail with a clear message if either kill has not happened within 60 s.
- Then await the watchdog and assert:
  - It returned 0.
  - The store has 20 `accepted` rows.
  - All 20 keys have exactly one `hunt.done` and exactly one `audit.accepted`, so no unit was hunted or finished twice.
  - There are exactly 2 `crew.restarted` events, both with `data.signal === "SIGKILL"`, and one `watchdog.done` saying "crew finished after 2 restarts".
  - There are exactly 2 `crew.resumed` events. Their messages are `picked up again from mutant <acceptedBeforeKill1 + 1> of 20 (stage: auditing)` and the same for kill 2.
  - `verifyFile(<dir>/events.jsonl).ok === true`. The torn-tail recovery event from task 04 is allowed.
- **Bad crew args:** `runWatchdog` with `crewArgs: ["--seed-fake", "x"]` returns 2, logs `watchdog.bad_args`, and logs no `crew.restarted`.
- **Gives up:** `onSpawn: c => c.kill("SIGKILL")`, `maxRestarts: 1`, `restartMs: 0`, crewArgs `["--seed-fake", "1"]`. It returns 1, logs exactly 1 `crew.restarted` and 1 `watchdog.gave_up`, and verifyFile is ok.
- **main:** `main(["--seed-fake", "2"], { ...process.env, NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" })` returns 0 with 2 accepted. `main([], { ...env, WATCHDOG_RESTART_MS: "-1" })` and `main([], { ...env, WATCHDOG_MAX_RESTARTS: "x" })` return 2 (stub `console.error` like test/night-shift.test.ts does).

## Interfaces you must match (do not change these files)
- `src/log/runlog.ts`: `openRunLog(dir, opts?): RunLog` with `append(agent, type, message, data?)` and `close()`; `verifyFile(path): VerifyResult`; type `LogEvent`.
- `src/store/db.ts`: `openStore(path): Store` with `nextUnfinished()`, `countByStatus()`, `close()`.
- `bin/night-shift.ts`: exits 0 when the queue is empty, exits 2 on bad args, logs `crew.resumed` with message `picked up again from mutant <n> of <total> (stage: <status>)`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, and functions nested no more than 4 levels deep (move test helpers to top level).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Create or change only these files: `bin/watchdog.ts`, `test/watchdog.test.ts`, `.env.example`. No new npm dependencies. Do not touch src/ or bin/night-shift.ts. If you believe one of them needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `bin/watchdog.ts` at 85% lines or more.
- The watchdog test passes 3 runs in a row.
- `git status --short` shows only the three files above.

## Verify (run these and paste the full output; do not shorten it with grep or tail beyond what is written here)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -16
- for i in 1 2 3; do node --test test/watchdog.test.ts 2>&1 | grep -E "^# (pass|fail)"; done
- D=$(mktemp -d); NIGHT_RUNS_DIR=$D FAKE_STEP_MS=0 node bin/watchdog.ts --seed-fake 5; echo "exit=$?"; cat $D/night-shift.log; node bin/verify-log.ts $D/events.jsonl

Commit message (the orchestrator uses it; do not commit yourself): feat: watchdog restarts the crew, 20-unit double-SIGKILL test

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about, in particular any flakiness you saw in the kill timing and how you dealt with it.
