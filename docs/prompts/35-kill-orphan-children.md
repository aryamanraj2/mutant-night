# Task 35: Kill everything an orphaned Tirion started

Context: Tirion starts each shell command in its own process group. When the crew is SIGKILLed, the next crew's `killOrphan` kills Tirion's group, but a command Tirion was running lives on with parent 1. In the 6-hour run this left 3 probe scripts, each using a full CPU core for 3 to 6 hours, one for each `killed a Tirion left running by an earlier crew` line at 00:37, 01:03 and 03:02.

Build:
1. `src/agents/tirion-runner.ts`, `killOrphanIn`
   - Before killing, list all processes once with `/bin/ps -A -o pid=,ppid=,pgid=` (`execFile`, no shell) and collect every descendant of the pid in the pidfile, at any depth.
   - Then SIGKILL the pid's own group, as today, and the process group of every descendant. Each group once. Never signal a group id of 1 or less, or the group of the current process. A group that is already gone is not an error.
   - Put the collection in a pure exported function, `descendantGroups(psOutput: string, rootPid: number): number[]`, that returns the distinct group ids of the descendants, without the root's own group. It must end on a parent loop in the input.
   - Wait until the root and the descendants are gone, with the existing deadline. The return value, the pidfile handling and the log line stay as they are.
   - If `ps` fails, kill the root's group as today.
2. Tests, in `test/tirion-runner.test.ts`:
   - `descendantGroups`: children and grandchildren in their own groups, unrelated processes left out, duplicates once, padded columns, a parent loop, empty input.
   - `killOrphan` with real processes: a process group leader that started a detached long-running child in its own group; both are gone afterwards, and an unrelated process started by the test is still alive. Clean up every process the test starts, also when it fails.
   - The existing `killOrphan` tests stay unchanged.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`. No new settings and no new dependencies.
- Change only the files named above.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- After a crew kill and restart, no process started by the earlier Tirion is left.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: kill the commands an orphaned Tirion left running

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
