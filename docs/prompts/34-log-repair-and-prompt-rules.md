# Task 34: Restore a log line lost in a crash, and stop Tirion's needless permission stops

Context: Two findings from the 6-hour run.
1. Every status change is written to the store first and to the run log second. A SIGKILL between the two leaves, for example, a mutant that is `accepted` in the store with no `audit.accepted` event. A finished mutant is never visited again, so the line stays missing for good. The same holds for `rejected`, `stuck` and a send-back. The run did not hit this, but the log is our evidence, so the crew must repair it.
2. 16 of Tirion's sessions stopped with `non-interactive prompt requested permission`. In 15 of them Tirion had written small probe scripts and then tried to delete them with `rm`; the other used `$(mktemp -d)`. Our `fail-on-ask` mode refuses both, which cost an attempt each time and left 2 mutants stuck. The mode stays as it is; the prompt has to say what is not allowed.

Build:
1. `src/log/repair.ts` (new): `export function repairLog(store: Store, log: RunLog, runsDir: string): number`
   - Read `events.jsonl` in `runsDir` (a missing file counts as empty) and compare it with the store. Append one event for each status change the log lacks, and return how many were appended.
   - `accepted` without an `audit.accepted` event for its key: agent `auditor`, type `audit.accepted`, message `mutant <first 8 of key>: accepted (log line restored after a crash)`, data `{ key, prUrl, restored: true }`; leave `prUrl` out when it is null.
   - `rejected` without `audit.rejected`: agent `auditor`, type `audit.rejected`, message `mutant <8>: rejected (<reason>) (log line restored after a crash)`, data `{ key, reason, restored: true }`.
   - `stuck` without `hunt.stuck`: agent `hunter`, type `hunt.stuck`, message `mutant <8>: stuck: <reason> (log line restored after a crash)`, data `{ key, reason, restored: true }`.
   - Fewer `audit.sent_back` events for a key than `store.sendBacks(key)`: append the missing ones, agent `auditor`, type `audit.sent_back`, message `mutant <8>: sent back (<reason>) (log line restored after a crash)`, data `{ key, reason, sendBack, restored: true }`, with the reason of that send-back taken from `store.history(key)`.
   - Run it twice and the second run appends nothing. It never edits or removes a line, and never writes to the store.
   - A restored accept has no `merged` field, because we cannot know it here. Say that in a comment.
2. `src/workflow/night.ts`, `runCrew`: call `repairLog` once, before the `crew.started` or `crew.resumed` line.
3. `src/agents/hunter.ts`, `buildHuntPrompt`: add these rules to the list, keeping every existing one:
   - Scratch files go in the temporary directory, never in the repository, and stay there: do not delete anything. Never run `rm`, `rmdir`, `unlink` or `mv`.
   - Run plain commands. No command substitution (`$(...)` or backticks), no `eval`, no network. Such a command ends the session and the work is lost.
   - The test must check behaviour by calling the code. It must not read source files or start processes (`readFileSync`, `readFile`, `createReadStream`, `child_process` are refused by the Auditor).
4. `README.md`, small corrections only:
   - The build prompts are `docs/prompts/01` to `34`.
   - Run log: `verify-log` detects an edited line, but not lines cut off the end; comparing with the head hash the watchdog pushed detects that too.
   - Gate 2: the list also names tests that read files or start processes, and gates 1 and 2 are checked again right before the commit.
5. Tests:
   - `test/repair.test.ts` (new): each of the four cases; a complete log appends nothing; a second run appends nothing; two send-backs with one event logged restores exactly the second, with its own reason; the log still passes `verifyFile` afterwards; a missing events file.
   - `test/night.test.ts`, following the existing SIGKILL tests there: a crew SIGKILLed between the `accepted` transition and its log line, then restarted, ends with exactly one `audit.accepted` event for that key and a valid log.
   - `test/hunter.test.ts`: the prompt contains the new rules.
   - If an existing test starts a crew on a store with finished mutants and an empty log, it may now see restored lines. Make that test's setup complete instead of loosening what it asserts, and list every such change in the report.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`. No new settings and no new dependencies.
- Change only the files named above, plus an existing test whose setup needs the change described in point 5.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- After any restart, every accepted, rejected, stuck and sent-back mutant in the store has its log line, exactly once.
- The Hunter's prompt tells Tirion not to delete files and not to use command substitution.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: restore log lines lost in a crash, and tell Tirion what fail-on-ask refuses

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
