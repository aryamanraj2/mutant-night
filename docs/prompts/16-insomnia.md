# Task 16: Insomnia, the chaos agent, and a time limit for the night

Context: on main, `bin/watchdog.ts` spawns the crew (`bin/night-shift.ts`), restarts it on any exit up to `WATCHDOG_MAX_RESTARTS`, and logs through `logOnce`. It opens the run log only while no crew is writing, because the hash chain must have a single writer. Idea.md section 5 asks for Insomnia: it SIGKILLs the crew at random intervals all night, and every kill appears in the log (`03:12  chaos  killed the crew (kill 4 of the night)`). The crew then has to pick up again with nothing repeated. The unattended run also needs a time limit (6 hours on Monday night).

Insomnia lives inside the watchdog process, as the agent `chaos`. It kills the crew, waits for it to exit, logs the kill, then lets the watchdog restart the crew. That keeps a single writer on the log at every moment, with no second process racing the crew for the hash chain.

Work in the worktree you were opened in (`~/mn-chaos16`), on branch `feat/insomnia`. Do not switch branches. Run `npm ci` once before anything else.

## Build

### 1. `src/chaos/insomnia.ts` (new, pure, no I/O)
```ts
export interface ChaosConfig { minMs: number; maxMs: number; seed: number }
/** CHAOS_MIN_MINUTES (default 5), CHAOS_MAX_MINUTES (default 25), CHAOS_SEED (default: Date.now()). Errors name the var. min must be > 0 and <= max. */
export function chaosConfigFromEnv(env: NodeJS.ProcessEnv): { config: ChaosConfig } | { errors: string[] };
/** Deterministic PRNG (mulberry32 or similar) from the seed; returns numbers in [0, 1). */
export function rng(seed: number): () => number;
/** A whole number of ms in [minMs, maxMs]. */
export function nextDelayMs(random: () => number, config: ChaosConfig): number;
```
Minutes may be decimals (`0.05` is 3 s), so tests and the 1-hour run can use short intervals.

### 2. `bin/watchdog.ts`
- `WatchdogOptions` gets `chaos?: ChaosConfig` and `deadlineMs?: number` (an absolute epoch ms).
- Spawn the crew with `detached: true`, so it leads its own process group, and kill the group (`process.kill(-pid, sig)`). Keep `stdio: "inherit"`. A non-detached child of the crew dies with it. (Tirion and the Auditor's suites run in their own groups; the Hunter cleans up an orphaned Tirion on its own.)
- **Chaos:** while a crew runs and `chaos` is set, arm a timer for `nextDelayMs(...)`. When it fires:
  1. SIGKILL the crew's group and wait for the `exit` event.
  2. `logOnce(runsDir, ...)` with agent `chaos`, type `chaos.kill`, message `killed the crew (kill <n> of the night)`, data `{ kill: n, pid, afterMs }`.
  3. Restart after `restartMs`.
  - Chaos kills do not count toward `maxRestarts`, and they do not log `crew.restarted`.
  - The kill counter starts from the number of `chaos.kill` events already in `<runsDir>/events.jsonl`, so a second watchdog on the same runs dir keeps counting the night.
  - Clear the timer when the crew exits on its own.
  - `logOnce` takes the agent name as a parameter now (the existing call sites pass `"watchdog"`).
- **Deadline:** when `deadlineMs` passes:
  1. Disarm chaos.
  2. Send SIGTERM to the crew's group, then SIGKILL after 30 s if it has not exited.
  3. Log `watchdog.deadline` (`night over: stopped the crew at the time limit`, data `{ chaosKills, restarts }`) and return 0.
  - The deadline is also checked before each restart.
  - If the crew finishes the queue first, log `watchdog.done` as today, with `chaosKills` added to its data.
- **`main` env:** `CHAOS=1` turns chaos on, with the config from `chaosConfigFromEnv`. `NIGHT_HOURS` (decimal, > 0) sets `deadlineMs = now + hours`. Bad values print the errors and return 2. Keep `.env.example` in sync: add `CHAOS`, `CHAOS_MIN_MINUTES`, `CHAOS_MAX_MINUTES`, `CHAOS_SEED`, `NIGHT_HOURS`, commented out, with their defaults.
- The watchdog logs `watchdog.started` with `{ chaos: <config or null>, deadline: <ISO or null> }` added to its data.

### 3. Tests
- `test/insomnia.test.ts` (new):
  - env parsing, with each error naming its var;
  - the same seed gives the same delays;
  - every delay is a whole number within `[minMs, maxMs]` over 1000 draws;
  - `min == max` works.
- `test/watchdog.test.ts`: keep every existing test. Add, with the fake crew the file already uses:
  - **Chaos on a 20-unit fake run:** `chaos` at 300 to 800 ms (seeded). At least 2 `chaos.kill` events with kill numbers 1, 2, ... in order. Every unit finishes exactly once. No `crew.restarted` events come from chaos kills. `verifyFile(<runs>/events.jsonl).ok` is true, and after each `chaos.kill` the next crew run logs `crew.resumed` or `crew.started`.
  - **Deadline:** a crew slowed so it cannot finish (use an existing slow option of the fake crew if there is one, otherwise `--max-units` and a fake that sleeps; you decide, constrained by not editing `bin/night-shift.ts`). With a deadline 1.5 s out, the watchdog returns 0 within 35 s, logs `watchdog.deadline`, and no crew process is left.
  - **Counter across watchdogs:** a runs dir that already has 2 `chaos.kill` events. The next kill is numbered 3.
  - `main` with `CHAOS=1` and a bad `CHAOS_MIN_MINUTES` returns 2. A bad `NIGHT_HOURS` returns 2.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function (split the watchdog loop into small functions), functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell. `Math.random` is not used (Sonar flags it); use the seeded `rng`.
- Never work around a type error with a cast or a variable. Process-group kills need `spawn` with `detached: true`.
- Kill-timing tests wait on the store or the log file, not on sleeps alone.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/chaos/insomnia.ts`, `bin/watchdog.ts`, `.env.example`, `test/insomnia.test.ts`, `test/watchdog.test.ts`. Do not change the crew (`bin/night-shift.ts`), the workflow, the agents, the store or the run log. If one needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `insomnia.ts` at 100% and `watchdog.ts` at 90% lines or more.
- `test/watchdog.test.ts` passes 3 times in a row.
- `pgrep -lf night-shift` prints nothing after the suite.

## Verify (run each from `~/mn-chaos16` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-16-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-16-test.log
- npm run coverage > /tmp/mn-16-cov.log 2>&1; echo "exit=$?"; grep -E "All files|insomnia|watchdog" /tmp/mn-16-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/watchdog.test.ts > /tmp/mn-16-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-16-$i.log; done
- pgrep -lf night-shift || echo "no leftover processes"

Commit message (the orchestrator uses it; do not commit yourself): feat: insomnia chaos agent and night time limit in the watchdog

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
