# Task 32: Wait when the plan limit is used up, and show local times in the report

Context: The crew runs for 6 hours unattended, and the Hunter and the Coach call Tirion on a Claude subscription plan. When the plan's 5-hour or weekly limit is used up, Tirion fails until the limit resets. Today `classify` in `src/agents/hunter.ts` handles this badly in two ways:
- `Usage limit reached` with exit 1 is `failed`. Three quick failures mark the mutant `stuck`, then the next one, so a used-up limit can mark every remaining mutant stuck within minutes.
- A limit message that also says `choose another model` matches `MODEL_MISSING_PATTERN`, so it is `bad-flags`. That throws, the crew dies, and the watchdog restarts it every 2 seconds until it gives up.
The right behaviour is the one a rate limit already gets: wait with backoff and spend no attempt.

Second, smaller: the report prints times in UTC while `night-shift.log` prints local time, so the same event shows two different times.

Build:
1. `src/agents/hunter.ts`
   - Add `const PLAN_LIMIT_PATTERN`, case-insensitive, that matches each of these texts: `Usage limit reached`, `Extra usage limit reached`, `5-hour limit reached`, `Weekly limit reached`, `Fable's weekly limit reached`, `Monthly usage limit reached`, `claude-plan is out of quota`, `quota exhausted; resets in 2h (03:10)`, `Your Claude plan's limit is reached`, `Your Claude plan's extra usage limit is reached`, `You've hit your limit`. Straight and curly apostrophes must both match. It must not match `Rate limit reached`, `The session cost cap is reached` or `couldn't find the model`. Keep the pattern simple: no nested quantifiers, nothing SonarQube would flag for backtracking.
   - Change the transient member of `Classification` to `{ kind: "transient"; planLimit?: true }`. Set `planLimit: true` only for a plan limit; leave the property out otherwise, so existing results stay deep-equal to `{ kind: "transient" }`.
   - `classify`: exit 2 stays `bad-flags` whatever the text. For exit 1, check the plan limit before `MODEL_MISSING_PATTERN`. For exit 0 where the outcome is not `completed`, a plan limit in the error is transient too. Match only what `failureText` returns (the JSON `error` field and stderr), never `final_text`. A completed exit 0 stays `ok` even if its text mentions a limit. Exit 75 stays transient, with `planLimit: true` when the text says so. Exit 143 and null are unchanged.
   - `runUntilSettled`: keep the backoff and the retry count as they are. For a plan limit the log message is `mutant <short>: the plan's limit is used up, retry <n> in <ms> ms` and the event data also has `planLimit: true`. The event type stays `hunt.retry`. Other transients keep today's message and data exactly.
2. `src/agents/coach.ts`: `adviceFrom` already throws on a transient result, and the Hunter then carries on with the raw reason. Keep that: the Coach must never wait or retry. Only make the reason say `the plan's limit is used up` instead of `Tirion busy` for a plan limit.
3. `src/report/data.ts` and `src/report/html.ts`: both have their own private `hhmm`. Export the one in `data.ts`, make it return local time as `HH:MM` (the same way `src/log/runlog.ts` does, two digits each), return the input unchanged when it does not parse, and have `html.ts` import it instead of its copy. Change nothing else in these two files: a designer is working on the report, so the diff must stay minimal.
4. Tests, in the existing files:
   - `test/hunter.test.ts`: every text above is `{ kind: "transient", planLimit: true }` with exit 1; the same with `; choose another model` added to `claude-plan is out of quota`; the three texts that must not match; `final_text` that mentions a usage limit does not count; exit 0 completed stays `ok`; exit 0 not completed with a limit error is transient; exit 2 stays `bad-flags`. Using the fake Tirion the way the `servererror-then-write` test does: a plan limit twice and then a written test ends `auditing`, with attempts still 1, two `hunt.retry` events that carry `planLimit: true`, and the backoff waits passed to `sleep`.
   - `test/coach.test.ts`: a plan limit makes the provider fail with the new reason after exactly one Tirion call.
   - `test/report-data.test.ts` and `test/report-html.test.ts`: the times are local. The tests must pass in any time zone, so set `process.env.TZ` to a fixed zone with a half-hour offset (`Asia/Kolkata`) in the test files and assert the shifted times; do not just compute the expected value with the same code.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions.
- No secrets in code. Never open `.env`. No new settings and no new dependencies.
- Change only the files named above, plus the fake Tirion fixture under `test/` if a new mode is needed.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- A used-up plan limit never marks a mutant stuck, never spends an attempt and never throws `Tirion rejected our flags`.
- The report and `night-shift.log` show the same clock time for the same event.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: wait out a used-up plan limit, and show local times in the report

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
