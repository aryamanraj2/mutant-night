# Task 13c: openStore waits for a busy database instead of failing

Context: CI on PR #12 failed in `test/real-crew.test.ts` ("--real survives a SIGKILL during the audit without repeating the Hunter"):
```
error: 'database is locked'
code: 'ERR_SQLITE_ERROR'
at openStore (src/store/db.ts:173:6)
at nextStatus (test/real-crew.test.ts:264:17)
at waitMidSuite (test/real-crew.test.ts:274:12)
```
The test opens the store while the crew process writes to it. `openStore` runs `PRAGMA journal_mode = WAL` before `PRAGMA busy_timeout = 5000`, so when another connection holds the write lock, the WAL pragma fails at once instead of waiting. This is a store bug, not a test bug: the watchdog, the Reporter and `bin/saboteur.ts` will all open the store while the crew writes.

Work in the worktree you were opened in (`~/mn-crew6`), on branch `feat/crew-gate6`. Do not switch branches.

## Build

### 1. `src/store/db.ts`
In `openStore`, run `PRAGMA busy_timeout = 5000` first, before `journal_mode`, `synchronous`, `foreign_keys` and the schema. No other change.

### 2. `test/store.test.ts`
Add one test. A child process (`spawn(process.execPath, ["-e", <script>])`, argument array, no shell) opens the same database file with `node:sqlite`, runs `BEGIN IMMEDIATE` and one write, creates a `locked` marker file, holds the lock for 500 ms (`Atomics.wait` on a `SharedArrayBuffer`), then runs `COMMIT` and exits 0. First create the database with `openStore` and close it, so the file is already in WAL mode, as in a real run. The test waits for the marker file (polling the file, with a 10 s deadline), then calls `openStore` on the same path. Assert that it returns a working store (for example `nextUnfinished()` does not throw), that the child exited 0, and that `openStore` took at least 200 ms (it waited for the lock). Before the fix this test fails with `database is locked`; check that once by temporarily swapping the two lines back, and say in your report that you did.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/store/db.ts`, `test/store.test.ts`.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass.
- The new test passed 5 times in a row, and `test/real-crew.test.ts` passed 3 times in a row with no global git config.
- `git status --short` shows only the two files above.

## Verify (run each from `~/mn-crew6` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-13c-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-13c-test.log
- npm run coverage > /tmp/mn-13c-cov.log 2>&1; echo "exit=$?"; grep -E "All files|db.ts" /tmp/mn-13c-cov.log
- for i in 1 2 3 4 5; do node --test --test-timeout=120000 test/store.test.ts > /tmp/mn-13c-s$i.log 2>&1; echo "store run $i exit=$?"; done
- H=$(mktemp -d); for i in 1 2 3; do HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H node --test --test-timeout=120000 test/real-crew.test.ts > /tmp/mn-13c-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-13c-$i.log; done

Commit message (the orchestrator uses it; do not commit yourself): fix: store sets busy_timeout before other pragmas

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
