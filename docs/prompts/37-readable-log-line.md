# Task 37: Restore the readable log line a crash lost

Context: `append` in `src/log/runlog.ts` writes the event to `events.jsonl` and then its line to `night-shift.log`. The crash sweep (`npm run crash-sweep`, task 36) showed that a SIGKILL between the two loses the readable line. The readable log is always exactly the events rendered one after the other (checked on four real runs), so what is missing at its end can be computed.

Build:
1. `src/log/runlog.ts`
   - Move the rendering of one event to its readable line into one small function used by `append` and by the repair. The output of `append` stays byte for byte the same.
   - In `openRunLog`, after the torn tail of `events.jsonl` was dropped and before anything is appended: render all events. If `night-shift.log` (a missing file counts as empty) is a proper prefix of that text, compared as bytes, append the rest with `appendDurable`. This covers a lost line, a line cut off in the middle, also inside a multi-byte character, and a message with line breaks.
   - In every other case leave `night-shift.log` alone: an edited log, or one written in another time zone, is not rewritten. The hash chain and `events.jsonl` are not touched by this.
   - Read and parse `events.jsonl` once per open, not twice.
2. `test/runlog.test.ts`: add tests for a lost last line, a last line cut inside `→`, a missing file, a message with a line break, a complete log that stays the same, an edited log that stays the same, and a torn event tail together with a complete readable log. Existing tests stay unchanged.
3. `test/crash-sweep/sweep.ts`: `night-shift.log` must now have exactly as many lines as `events.jsonl` after every restart. Remove the count of lost lines and its part of the summary.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Never import or install anything from @omega/*. No new dependencies or settings.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`.
- Change only the files named above.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- The sweep passes with equal line counts at every save.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- node --test test/runlog.test.ts test/repair.test.ts test/verify-log.test.ts
- npm run crash-sweep

Commit message (orchestrator uses it; do not commit yourself): fix: restore the readable log line a crash lost

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
