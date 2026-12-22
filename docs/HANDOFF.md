# Orchestrator handoff (Tue Dec 22, 13:15 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md fully, then docs/STATUS.md and docs/RUN-CHECKLIST.md. You never write product code; Tirion does. **Submission deadline: Wed Dec 23, 11:59 PM IST.** We are behind: the 6-hour run has not happened yet.

## State
- Main is at `44e4f77`. 17 is merged (Reporter summary, Discord, report at the end of the night).
- **PR #18 (`feat/log-anchor`: tasks 19, 19b, 19c, 19d) is verified, CI green, SonarCloud gate OK, 0 issues and 0 hotspots, but not merged yet.** It adds the log anchor: with `ANCHOR_MINUTES=15` the watchdog pushes the run log's head hash to a `runs/<date>-<runs dir>` branch. Aryaman merges it; then `git pull` main in `~/mutant-night`.
- The 1-hour test passed (Dec 21, `~/nightshift-runs/day1h`): 33 accepted, 5 rejected, 1 stuck, 4 Insomnia kills each resumed, verify-log OK. That is about 33 mutants an hour.
- The Hunter runs Tirion on the `chatgpt` profile with `gpt-6-luna` (ChatGPT Go plan, set in `~/nightshift-runs/env.sh`), so runs do not use the Claude plan. That Claude plan is shared by this chat and every Tirion build session.
- Bedrock (Nova, used for the Reporter summary) is throttled on the daily token quota, so the report uses the fallback summary built from the numbers. That is fine.
- The fork's own CI (`test.yml` on aryamanraj2/picomatch) is turned off for the runs. Turn it back on after submitting.
- Run files: `~/nightshift-runs/env.sh`, plus `~/nightshift-runs/cache/` with the Stryker reports for `lib/picomatch.js` (69 survivors) and `lib/parse.js` (505 survivors).

## Do next, in order
1. Once #18 is merged: `git pull` main, then follow RUN-CHECKLIST section A (remove the old fork worktrees, the fork clean at `b99e160`, `R=~/nightshift-runs/night1`, copy both cached reports).
2. **Start the 6-hour run now; do not wait for night.** It only has to be 6+ consecutive unattended hours. Start it in the background from this session so you are notified on exit:
   `cd ~/mutant-night && bash -c '. ~/nightshift-runs/env.sh; export NIGHT_RUNS_DIR=$HOME/nightshift-runs/night1; exec caffeinate -dimsu env TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 ANCHOR_MINUTES=15 node bin/watchdog.ts --real' > ~/nightshift-runs/night1/watchdog.out 2>&1`
   Check the first 2 minutes of `night-shift.log` once (Saboteur loaded the cache, the first hunt started, one `anchor: pushed` line in watchdog.out), then stay quiet. Do not `git pull` or switch branches in `~/mutant-night` while it runs.
3. While it runs, in parallel (another worktree, not `~/mutant-night`):
   - README (Idea.md section 11): what it does, how to run it (point to RUN-CHECKLIST), the architecture (Saboteur, Hunter, Auditor's 6 gates, Reporter, watchdog, Insomnia, log anchor), the AI tools used (Tirion builds and runs the Hunter, Claude Code orchestrates and reviews, Omega, SonarQube Cloud), and the SonarCloud link. A README is docs, so a teammate or Tirion can write it. Leave the numbers until the run is done.
   - A storyboard for the 3-minute demo video: Tirion building, a pull-the-plug clip (kill mid-job, restart, resume), the morning report, and the anchor branch on GitHub.
4. After the run: `node bin/verify-log.ts`, check every kill resumed, each mutant accepted once, no leftover processes, and that the anchor branch's head.json count matches the log. Then commit the run's evidence into the repo `runs/` folder: events.jsonl, night-shift.log, morning-report.html. Not state.db, journal.db, checkpoints or worktrees, which `.gitignore` already covers. Update STATUS, and fill the README numbers in.
5. Wednesday: the video, the final README, the submission form. Every teammate registered. Turn the fork CI back on.

## Rules that bite
- Verify every Tirion report yourself: the diff, typecheck, tests, and the CI-like run (`H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H npm run coverage`). Commit only the named files with the prompt's message and **no AI trailers**, push, open the PR, then check CI plus the SonarCloud gate, issues and hotspots via the API (CLAUDE.md section 6). The human merges.
- Headless Tirion for a build or fix prompt (when Aryaman is away): `cd <worktree> && tirion --prompt "Read docs/prompts/NN-x.md and carry out that task exactly as written. Leave changes uncommitted." --format result-json --prompt-permission-mode fail-on-ask --build-provider-profile claude-plan --build-base-model claude-sonnet-5-5`
- SonarCloud flags `execFile("git")` with a custom env in new code (S4036). Use an absolute path, as in anchor.ts.
- Never print `.env` or tokens. The Discord webhook URL is a secret.
- Keep replies short: the verdict, the next step, and what Aryaman must do by hand.
