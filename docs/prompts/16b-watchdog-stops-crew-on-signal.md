# Task 16b: The watchdog stops the crew when it gets SIGINT or SIGTERM

Context: task 16 spawns the crew with `detached: true`, so the crew leads its own process group. That was needed for chaos kills, but it means Ctrl-C in the terminal (SIGINT to the foreground group) no longer reaches the crew. The orchestrator checked it: SIGINT killed the watchdog, and the crew (`night-shift.ts --seed-fake 20`) kept running with nobody supervising it. A second watchdog on the same runs dir would then put two writers on the hash-chained log. The same happens on SIGTERM (for example `kill <watchdog pid>`).

The fix: the watchdog handles SIGINT and SIGTERM itself and stops the crew the way the deadline does.

Work in the worktree you were opened in (`~/mn-chaos16`), on branch `feat/insomnia`. Do not switch branches. Task 16 is already committed on this branch; build on it.

## Build

### 1. `bin/watchdog.ts`
- `runWatchdog` installs handlers for SIGINT and SIGTERM while it runs, and removes them before it returns (use `process.once` or `process.on` plus `process.off`; the tests call `runWatchdog` many times in one process).
- On the first signal:
  1. Disarm chaos and stop restarting.
  2. If a crew is running, send SIGTERM to its group, then SIGKILL after `TERM_GRACE_MS` if it has not exited, the same path the deadline uses. Reuse that code; do not copy it.
  3. After the crew has exited, log `watchdog.stopped` as agent `watchdog`: message `stopped by <SIGINT|SIGTERM>: stopped the crew`, data `{ signal, chaosKills, restarts }`.
  4. Return `128 + signal number` (130 for SIGINT, 143 for SIGTERM).
- A second SIGINT or SIGTERM while the crew is still stopping sends SIGKILL to the crew's group at once.
- A signal that arrives while no crew runs (between a crew exit and the next restart) logs `watchdog.stopped` and returns at once, without starting another crew.
- `main` passes the return value through unchanged (the CLI entry already sets the process exit code from it; check that it does).

### 2. `test/watchdog.test.ts`
Keep every existing test. Add, with helpers at top level:
- **SIGINT while a crew runs:** start `bin/watchdog.ts` as a child process with `spawn(process.execPath, [watchdogPath, "--seed-fake", "20"], { env: { ...process.env, NIGHT_RUNS_DIR: <tmp>, FAKE_STEP_MS: "2000" } })`. Wait until `events.jsonl` shows `crew.started`, then send SIGINT to the watchdog pid only. Assert: exit code 130 within 35 s, one `watchdog.stopped` event with `data.signal === "SIGINT"`, `verifyFile(...).ok`, and no process left in the crew's group (take the crew pid from the `crew.started` event, or another reliable source you decide on, and check `process.kill(-pid, 0)` throws).
- **SIGTERM:** the same with SIGTERM, exit code 143.
- Run the new tests against the task-16 version of `bin/watchdog.ts` first (`git stash` only the watchdog change, or copy the file aside) and confirm they fail there. Say in the report how they failed.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell. No `Math.random`.
- Never work around a type error with a cast or a variable. Process-group kills need `spawn` with `detached: true`.
- Kill-timing tests wait on the log file or the store, polling every 100 ms, not on sleeps alone. Tests that start processes kill them in `finally`.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `bin/watchdog.ts`, `test/watchdog.test.ts`. If anything else needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `watchdog.ts` at 90% lines or more.
- The two new tests fail on the task-16 watchdog and pass on yours.
- `test/watchdog.test.ts` passes 3 times in a row.
- `pgrep -lf night-shift` prints nothing after the suite.

## Verify (run each from `~/mn-chaos16` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-16b-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-16b-test.log
- npm run coverage > /tmp/mn-16b-cov.log 2>&1; echo "exit=$?"; grep -E "All files|insomnia|watchdog" /tmp/mn-16b-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/watchdog.test.ts > /tmp/mn-16b-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-16b-$i.log; done
- pgrep -lf night-shift || echo "no leftover processes"

Commit message (the orchestrator uses it; do not commit yourself): fix: watchdog stops the crew on SIGINT and SIGTERM

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you changed, (3) the full output of the verify commands, (4) how the new tests failed on the task-16 watchdog, (5) the SonarQube smells you avoided or could not check, (6) anything you were unsure about.
