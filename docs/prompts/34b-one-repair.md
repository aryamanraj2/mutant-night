# Task 34b: One repair for lost log lines, with the gate number

Context: Task 34 is correct, but as you reported, `src/workflow/night.ts` already has `repairSendBackLog` (with `loggedSendBacks`), which restores a lost `audit.sent_back` line with its `gate`. `repairLog` now runs first and restores the same line without `gate`, so the report shows gate 0. A live crew writes the line itself, so after `repairLog` at the start of `runCrew` the older function has nothing left to do.

Build:
1. `src/log/repair.ts`: a restored `audit.sent_back` and a restored `audit.rejected` also carry `gate`, the number from a reason that starts with `gate <n>: `, or 0 when the reason has no such start.
2. `src/workflow/night.ts`: remove `repairSendBackLog`, its call, and `loggedSendBacks` and any import that nothing else uses. Change nothing else there.
3. Tests: `test/repair.test.ts` expects `gate` (one case with a reason that names a gate, one without). In `test/night.test.ts` keep every existing SIGKILL test for send-backs and what it proves: one `audit.sent_back` per send-back, right reason, right gate. Only an assertion on the exact message text may change, to the restored text.

The constraints of task 34 still hold. Do not commit.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test
- npm run coverage

Report back with: what changed, the summary lines of the verify commands, every existing assertion you changed and why, and anything you were unsure about.
