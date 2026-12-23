# Task 38: The real results in the README

Context: The 6-hour run is done and checked. The results table in `README.md` still says TBD. The orchestrator has put the run's files in `runs/night2/` (`events.jsonl`, `night-shift.log`, `morning-report.html`); do not change them. Every number below was checked by the orchestrator. Use only these numbers, and do not round or add any.

Build, in `README.md` only:
1. The section `## Results of the 6-hour run`: remove the RESULTS comment, and fill the table with
   - Hours unattended: 6 (00:00 to 06:00 IST, Dec 23), on `lib/parse.js` of our picomatch fork
   - Tests accepted: 168, all merged into the fork, none twice
   - Rejected: 0. Sent back once: 1 (the Coach advised, the next try was accepted)
   - Stuck: 22 (the Hunter judged 20 of them equivalent, 2 were lost to permission stops)
   - Unfinished at the deadline: 1
   - Insomnia kills: 23, each resumed
   - Mutation score of `lib/parse.js`: 75.0% before, 83.3% after (1518, then 1686 of 2023 mutants caught)
   Below the table, in plain sentences:
   - Every accepted test passed the SonarQube quality gate on its own pull request before it was merged. Link the merged pull requests: `https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged`. In this run SonarQube rejected no test.
   - The log, its hash chain and the morning report are in [`runs/night2/`](runs/night2/). Check the log with `node bin/verify-log.ts runs/night2/events.jsonl`: 1628 events, head `29f7d4e97c23`. The watchdog pushed the same head to the branch [`runs/2026-12-22-night2`](https://github.com/aryamanraj2/mutant-night/tree/runs/2026-12-22-night2) during the night.
2. In `## Quality`, one short paragraph about `npm run crash-sweep`: it counts every save the practice crew makes (SQLite commits, checkpoints, both logs), then for each save starts a new crew, SIGKILLs it right there, restarts it and compares the end state with a run without crashes. With 4 practice mutants that is 211 saves, and every restart ended in the same state. It runs in CI on every pull request. It covers the practice crew only, so not Tirion, GitHub or SonarQube.
3. `docs/prompts/01` to `35` in `## AI tools used`: link the folder `docs/prompts/` instead of naming a range.
4. A short section `## Next steps` before `## Team and license`: a Prospector that looks for bugs that already exist in the code where mutants survive, judged by something other than the code itself (our Hunter treats the original code as correct, so a test can lock in an existing bug). Say that this is not built.
5. Anything else in the README that the points above make wrong.

Style: plain, short sentences for a reader who has not seen the project. No sales language. Do not claim that SonarQube catches bad tests, that nothing ever runs twice, or that the stuck mutants are impossible to catch.

Constraints:
- Change only `README.md`.
- Never open `.env` or `.env.example`.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Verify (run it as its own plain command):
- node bin/verify-log.ts runs/night2/events.jsonl

Commit message (orchestrator uses it; do not commit yourself): docs: results of the 6-hour run

Report back with: (1) what you changed in 3 to 6 lines, (2) the output of the verify command, (3) anything you were unsure about.
