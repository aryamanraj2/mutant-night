# Task 25: Pull the plug on the watchdog, not only the crew

Context: The judges' main test is: start the program, close the terminal mid-job, start it again; it must continue from the last saved step and repeat nothing. We fail it. The crew runs detached (its own process group), and the watchdog only handles SIGINT and SIGTERM. Closing the terminal (SIGHUP) or a SIGKILL of the watchdog leaves the old crew running. A restart then runs two crews on one runs dir: work is done twice at once and two writers break the hash chain (`verify-log`: "prevHash mismatch"). Checked by hand with `node bin/watchdog.ts --seed-fake 12`. Insomnia never found it because it only kills the crew.

Build:
1. `src/store/lock.ts`:
   - `export interface RunLock { release(): void }`
   - `export function acquireLock(file: string, waitMs: number): RunLock | undefined`: opens `file` with node:sqlite `DatabaseSync`, sets `PRAGMA busy_timeout = <waitMs>` first, then `BEGIN EXCLUSIVE`, and keeps the connection open. The operating system drops the lock when the process dies in any way, so there is no pid file, no stale lock and no pid-reuse bug. Returns undefined when the lock is still held after waitMs; any other error is thrown. The database stays in the default rollback journal mode (WAL would not lock). `release()` rolls back and closes, and is safe to call twice.
2. `bin/night-shift.ts`:
   - After the arguments and config are valid and the runs dir exists, take `<runsDir>/crew.lock` (wait 15 s) BEFORE `openStore` and `openRunLog` (opening the log can already write). Hold it until the store and log are closed. If it is not free: print `another crew is running in <runsDir>` to stderr and return 1 (not 2: the watchdog treats 2 as bad arguments and ends the night).
   - When the process was started with an IPC channel, die with the watchdog: on `disconnect`, SIGKILL the crew's own process group (`process.kill(-process.pid, "SIGKILL")`), or only itself when it does not lead a group (ESRCH). Resuming after a SIGKILL is what this project is built for, so this needs no clean-up. Do this in the entry-point block, before `main`, and call `process.channel?.unref()` AFTER adding the listener (adding it refs the channel), so a finished crew still exits by itself. Without a channel nothing changes.
3. `bin/watchdog.ts`:
   - `STOP_SIGNALS` gains `SIGHUP`: same path as SIGINT, logs `watchdog.stopped`, exit code 129.
   - A closed terminal makes writes to stdout and stderr fail (EIO, EPIPE). In the entry-point block add error listeners on both streams that ignore those two codes and rethrow others, so the watchdog still stops the crew and logs.
   - Spawn the crew with `stdio: ["inherit", "inherit", "inherit", "ipc"]`.
   - Before anything is read from or written to the run log: take `<runsDir>/watchdog.lock` (wait 15 s) and hold it until the night is over (after the last anchor), then take and release `<runsDir>/crew.lock` (wait 15 s) so a crew that is still dying is gone. If either is not free: print `another night is running in <runsDir>` to stderr and exit 2 without touching the log.
   - Keep the wait times injectable through the options object so tests are fast.
4. `.gitignore`: add `runs/**/*.lock`.
5. Tests:
   - `test/lock.test.ts`: second acquire on a held lock returns undefined after about waitMs; free after release; free after the holding process is SIGKILLed (child process); release twice; a non-lock error is thrown.
   - `test/watchdog.test.ts` (real processes, fake crew, FAKE_STEP_MS high enough to be mid-job, REPORT_AT_END=0), one test each for SIGHUP and SIGKILL sent to the watchdog: wait until the log shows at least 2 accepted units; send the signal; start a second watchdog on the same runs dir at once, with no pause; assert that the first crew's pid is gone, the second run exits 0, every seeded unit has exactly one `audit.accepted` event, no unit has two `hunt.done` events except the one that was in flight, there is a `crew.resumed` event after the signal, and `verifyFile` is ok. Also: SIGHUP exits 129 and logs `watchdog.stopped`.
   - A second watchdog on a runs dir whose watchdog is alive exits 2 and leaves events.jsonl byte-identical (use a short wait).
   - A crew started alone while another holds crew.lock returns 1 and writes nothing to the log.
   - A crew with an IPC channel still exits by itself with code 0 when the queue is empty.
   - Every test kills what it started, also on failure. Use condition polling with a time limit, not fixed sleeps.

Interfaces you must match: `runWatchdog`/`WatchdogOptions`, `decide`, `openRunLog`, `openStore`, `verifyFile` as they are. Insomnia, the deadline, the anchor and Ctrl-C keep their behaviour.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Change only the files named above. No new dependencies. Never open .env or .env.example. Work only inside this worktree. Never use pkill or killall: stop only processes your tests started, by pid.

Done when:
- The SIGHUP and SIGKILL tests pass 5 times in a row (`node --test test/watchdog.test.ts`), and fail when the fix in bin/ is reverted (say how you checked).

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: closing the terminal or killing the watchdog no longer leaves a second crew

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
