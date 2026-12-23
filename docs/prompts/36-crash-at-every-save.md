# Task 36: Crash the practice crew at every save

Context: Existing tests SIGKILL the crew at moments we picked. This task kills it after every single save it makes, restarts it, and checks that the end state is the same as without a crash. The practice crew (`bin/night-shift.ts --seed-fake`) uses no Tirion, GitHub or SonarQube. The orchestrator tried the idea: 4 mutants with `FAKE_SEND_BACK_EVERY=2` and `FAKE_COACH=1` make 211 saves, the same list in the same order each time.

Build:
1. `test/crash-sweep/hook.ts`, a preload for `node --import`. It runs before the app is loaded.
   - A save is one write that reached a file, counted right after it happened:
     - `node:fs`: `writeSync`, `writeFileSync`, `appendFileSync`, `renameSync`, `truncateSync`. Replace them on the default export of `node:fs`, then call `syncBuiltinESMExports()` from `node:module`, so named imports see them too. Do not count writes to file descriptors 1 and 2, or the hook's own writes.
     - `node:sqlite`: patch `DatabaseSync.prototype.exec` and `StatementSync.prototype.run`, `get` and `all`. Count a call when `isTransaction` is false on the database after it returns, so a transaction is one save, at its COMMIT. Do not count `BEGIN`, `ROLLBACK`, `PRAGMA` or `SELECT`. To know a statement's database and SQL, patch `DatabaseSync.prototype.prepare` and remember both in a `WeakMap`.
   - Append one line per save to the file in `SWEEP_SAVES`: `<n> <file name> <operation>`. The file name has no directory; use the name behind the file descriptor (remember it from `openSync`).
   - When the count reaches `SWEEP_CRASH_AT`, write that line first, then `process.kill(process.pid, "SIGKILL")`. Without `SWEEP_CRASH_AT` it only counts.
2. `test/crash-sweep/sweep.ts`, a `node:test` file. Its name does not end in `.test.ts` on purpose: it must not run in `npm test` or `npm run coverage`, where it would slow down tests with time limits.
   - Each crew is `process.execPath` with `--no-warnings --import <hook> bin/night-shift.ts --seed-fake 4`, in its own temporary runs dir, with an environment built from scratch: `PATH`, `HOME` (the temporary dir), `NIGHT_RUNS_DIR`, `FAKE_STEP_MS=0`, `FAKE_SEND_BACK_EVERY=2`, `FAKE_COACH=1`, `NODE_COMPILE_CACHE` (one temporary dir for the whole sweep) and the hook's variables. Kill a crew that takes longer than 60 s, and count that as a failure.
   - Run once without a crash: exit code 0. Keep its list of saves and its end state. Check that the list has saves for `state.db`, `journal.db`, `lessons.db`, `events.jsonl`, `night-shift.log` and a checkpoint file, so a broken hook cannot pass.
   - Then for every N from 1 to the number of saves: run a crew with `SWEEP_CRASH_AT=N`, check it died by SIGKILL and that its saves are exactly the first N of the crash-free list, run it again in the same runs dir without a crash, and check:
     - exit code 0;
     - the end state equals the crash-free one: for every mutant its key, status, attempts, reason and its transitions (from, to, reason), without timestamps;
     - `verifyFile` says the event log is intact;
     - every mutant has exactly one `audit.accepted` event, and as many `audit.sent_back` events as in the crash-free run;
     - `lessons.db` holds the same lesson keys as in the crash-free run, each once (`SqliteMemoryStore`, as in `test/night.test.ts`);
     - `night-shift.log` has as many lines as `events.jsonl`, or exactly one fewer. A kill between the two writes loses the readable line; `events.jsonl` is the record. Count how often this happens, do not hide it.
   - Run several N at the same time: `Math.max(2, availableParallelism() - 2)`. Go on after a failure, and at the end fail with a list of every N that failed, its save (file name and operation) and why.
   - Print one summary with `t.diagnostic`: the number of saves, how many there are per file, how many crashes were recovered from, and how many times the readable log lost a line. Take every number from the run itself.
   - Remove each temporary dir when its N is done, also after a failure.
3. `package.json`: add the script `"crash-sweep": "node --test test/crash-sweep/sweep.ts"`. Change nothing else.
4. `.github/workflows/ci.yml`: one step `Crash at every save` that runs `npm run crash-sweep`, between `Test with coverage` and the SonarQube scan. Change nothing else.

If the sweep finds a real bug in `src/` or `bin/`, do not fix it and do not weaken the check: leave it failing and report which save and what differed.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Use node:test and node:assert. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`. No new dependencies.
- Change only the files named above. Nothing in `src/` or `bin/` changes.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- `npm run crash-sweep` kills the practice crew after every save, and every restart ends in the same state.
- It runs in CI, and `npm test` does not run it.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm run crash-sweep

The orchestrator runs `npm test` and `npm run coverage`; you do not need to.

Commit message (orchestrator uses it; do not commit yourself): test: crash the practice crew at every save

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, including the sweep's numbers, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
