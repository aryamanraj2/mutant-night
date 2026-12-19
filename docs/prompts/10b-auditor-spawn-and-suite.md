# Task 10b: Auditor fix, real process-group kill and a working test suite command

Context: task 10 is written and uncommitted in this worktree (`~/mn-auditor`, branch `feat/auditor`): `src/agents/auditor.ts` and `test/auditor.test.ts`. Typecheck passes but the tests fail and hang. The orchestrator found two root causes:

1. **The hang.** `runCommand` passes `detached: true` to `execFile` through a variable to get past the type error. `execFile` does not forward `detached` to `spawn`, so the child is not a process-group leader, `process.kill(-pid, "SIGKILL")` throws `ESRCH`, the catch swallows it, and a hung suite is never killed. Proof:
   ```
   execFile(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true })
   process.kill(-child.pid, "SIGKILL")  -> ESRCH
   ```
   The type error was right. Do not work around types again; if a type says an option does not exist, the option is not used.
2. **Gate 3 fails on every fixture.** The test fixture's suite command `[process.execPath, "--test", "test/"]` (from prompt 10, the orchestrator's mistake) does not work on Node 22: `node --test test/` treats `test/` as a module path and reports `Cannot find module '.../test'` as one failing test.

Work in the worktree you were opened in, on branch `feat/auditor`. Do not switch branches.

## Change

### `src/agents/auditor.ts`
Rewrite `runCommand(argv, cwd, timeoutMs)` on `spawn` (import from `node:child_process`; argument array, no shell):
- `spawn(argv[0], argv.slice(1), { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] })`.
- Collect stdout and stderr into one string; keep at most the last 1 MiB (drop from the front) so a chatty suite cannot grow memory without bound.
- On timeout: set `timedOut = true`, then `process.kill(-child.pid, "SIGKILL")`; if that throws, fall back to `child.kill("SIGKILL")`. No empty catch: the fallback is the catch body.
- Resolve on the child's `close` event with `{ code, timedOut, output }`, where `code` is the exit code or `null` when killed by a signal. Also resolve (with `code: null` and the error message in `output`) on the `error` event, for example when the command does not exist. Clear the timer in both paths and resolve only once.
- Keep `CommandResult`, the gate functions and everything else as they are.

### `test/auditor.test.ts`
- Change `SUITE` to `[process.execPath, "--test"]` (Node's default discovery finds `test/*.test.js` in the worktree).
- Add one test that calls `runGates` with a testCommand that does not exist (for example `["/nonexistent/mn-suite"]`): rejected at gate 3, no hang.
- Keep the existing hang tests (`a suite that hangs ... timed out`, `a mutant that makes the suite hang counts as killed`). They must now finish in under 5 s each.
- Add one assertion to the gate 3 timeout test that no process from the hung command is left: after `runGates` returns, `process.kill(-pid, 0)` for the group throws `ESRCH`. If you cannot get the pid without changing exports, instead have the hanging command write its own `process.pid` to a file in the temp dir, then assert `process.kill(pid, 0)` throws.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep. Child processes through `spawn` or `execFile` with an argument array, never a shell.
- Every test run you start must have a time limit, so a hang shows up as a failure and not a stuck session: use `node --test --test-timeout=60000 ...` and never start test runs in the background.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Change only `src/agents/auditor.ts` and `test/auditor.test.ts`. Do not change the store, the worktree module, the Hunter, the workflow or `.env.example`.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/auditor.ts` at 85% lines or more.
- `node --test --test-timeout=60000 test/auditor.test.ts` passes 3 times in a row, each run under 60 s.
- `git status --short` in `~/mn-auditor` shows only the two files.

## Verify (run each from `~/mn-auditor` and paste the full output; do not pipe a command into tail, so its exit code shows)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-aud-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-aud-test.log
- npm run coverage > /tmp/mn-aud-cov.log 2>&1; echo "exit=$?"; grep -E "All files|auditor" /tmp/mn-aud-cov.log
- for i in 1 2 3; do /usr/bin/time -p node --test --test-timeout=60000 test/auditor.test.ts 2>&1 | grep -E "^# (pass|fail)|^real"; done
- pgrep -lf "setInterval" || echo "no leftover processes"

Commit message (unchanged; the orchestrator commits 10 and 10b together): feat: auditor gates 1 to 5, deterministic

Plan first: show the plan in 3 to 6 lines, then build.

Report back with: (1) what you changed in 2 to 4 lines, (2) the files changed, (3) the full output of the verify commands, (4) anything you were unsure about.
