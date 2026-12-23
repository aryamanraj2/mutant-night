# Orchestrator handoff (Tue Dec 22, 18:30 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md fully, then docs/STATUS.md, then this file. Tirion writes all product code; you write only in `docs/`. **Submission deadline: Wed Dec 23, 11:59 PM IST.** We do not have a 6-hour run or a video yet, and we cannot qualify without both.

## What Aryaman decided
- Build the Omega changes one at a time, each by Tirion on Sonnet 5.6, before night2: second chances, auto-merge, Coach, memory. All four are merged.
- The orchestrator merges a PR itself once its own checks, CI and the SonarCloud gate are green on that exact commit (Aryaman asked for this).
- Aryaman's friend designs the morning report. Do not build the report or the voice note. Tirion's half-finished work from prompts 23 and 24 is uncommitted in `~/mn-report` and `~/mn-voice`; leave it there.
- Aryaman was annoyed once when a build was started from a question. If a message is a question or an idea, answer it; start new kinds of work only after a clear yes.
- Replies: short, plain English, no jargon. Verdict, next step, what they must do by hand.

## State (Tue Dec 22, 18:30)
- Main has PR #19 to #28. 354 tests, 98.8% coverage. No run and no build is active.
- #21: closing the terminal or killing the watchdog stops the old crew; one watchdog and one crew per runs dir (SQLite locks).
- #22: Omega's tool journal is keyed by the mutant alone; Tirion, Stryker and the target's tests no longer see our tokens (`src/agents/child-env.ts`).
- #23: second chances. The Auditor sends a failed test back to the Hunter with the reason (`HUNT_MAX_SEND_BACKS`, default 2), including failed SonarQube conditions and issues. A SonarQube timeout still rejects.
- #24: auto-merge (`AUTO_MERGE=1`). Squash-merges into the fork's master after SonarQube passed that exact commit. Every test goes in its own new file. A PR that already conflicts cannot be analysed and is rejected; if only the merge fails, the mutant stays accepted.
- #25: the Coach (`COACH=1`), an Omega agent whose model is Tirion on the Hunter's profile. Also fixed relative runs dirs, which had stopped Tirion from starting.
- #26: the Coach's memory (`lessons.db` in the runs dir, Omega's `SqliteMemoryStore`).
- #27: `.env.example` and README match the code. The README results table is still TBD.
- #21 to #25 worked in the short real test (Dec 22, 18:58). The memory of #26 ran without errors but had nothing to recall yet.
- night1 (Dec 22, 13:17 to 14:54) was stopped: 0 accepted. Cause: mostly the Hunter's model (`gpt-6-luna` 2 of 6, Sonnet 5.6 6 of 6 on the same mutants), plus a SonarCloud Automatic Analysis outage. The fork now scans from its own GitHub Actions workflow (`sonar.yml`), and Automatic Analysis is off.
- Scratch tests against the fork clone: the Coach's `input` makes a worktree, which resets an existing local `mutant/<key>` branch to the base commit. Use a mutant without a branch, or a copy of the clone.

## Do next, in order
Steps 1 to 5 are done (step 5: see STATUS.md, 26 of 26 merged). **Ask Aryaman before step 6.**
5b. Done (PR #28): a used-up plan limit is waited out and spends no attempt. After about 75 minutes of waiting the crew exits and the watchdog restarts it, so a long limit adds a few restarts to the report. The report shows local times, except the footer's `Generated` line (UTC).
6. **night2, the 6-hour run.** Aryaman first uses their Claude usage reset, because the Hunter runs on the Claude plan. Mac on power, lid open. Section below.
7. After night2: `node bin/verify-log.ts`, every kill resumed, each mutant accepted once, no leftover processes, anchor head matches. Commit `events.jsonl`, `night-shift.log`, `morning-report.html` to `runs/night2/`. README results table (still TBD). Demo video from `docs/DEMO.md` (update it: second chances, close the terminal instead of `kill -9`). Drafts for the feedback form and the X and LinkedIn posts. Then `gh workflow enable test.yml --repo aryamanraj2/picomatch`.

By hand, Aryaman: Future AGI account, then `FI_API_KEY` and `FI_SECRET_KEY` in `.env` (Omega then sends traces by itself; tested against a local server only); the feedback form (required); star Omega; optional `DISCORD_WEBHOOK_URL`.

## Running Tirion
```sh
cd ~/mutant-night && git worktree add ~/mn-<name> -b <branch> main
cp -Rc ~/mutant-night/node_modules ~/mn-<name>/node_modules    # a real copy, not a symlink
cd ~/mn-<name> && tirion --prompt "Read docs/prompts/NN-x.md and carry out that task exactly as written. node_modules is inside this workspace; read Omega's types with relative paths, and never read outside this folder. Leave changes uncommitted. Never open .env or .env.example, never use the network from the shell, never run rm, mv, git checkout, git restore, git stash, git reset or git clean, and run each verify command as its own plain command without command substitution." --format result-json --prompt-permission-mode fail-on-ask --build-provider-profile claude-plan --build-base-model claude-sonnet-5-6 > <scratch>/tNN.json 2>&1
```
- Run it in the background. Under `fail-on-ask` it stops at the first permission request: reading outside the folder (a symlinked node_modules counts), `.env.example`, network, deleting or overwriting from the shell, command substitution. The exit code is in the output; "completed (exit code 0)" on the background task is only the wrapper.
- To continue a stopped session: `tirion --resume sess_<id> --prompt "..."` with the same flags. Not `--session-id`.
- `.env.example` edits are blocked in this mode. Plan for that in step 4.
- The SonarQube MCP tools are not available in headless builds; SonarQube is checked on the PR.

## Checking and merging
- Read the whole diff. Run typecheck and the CI-like suite: `H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H npm run coverage`. Also pull the plug by hand on the fake crew: close a real terminal (a Python `pty` works) and SIGKILL the watchdog, restart at once, then check each unit accepted once and `verify-log` OK.
- Commit only the named files with the prompt's message, **no AI trailers**. Push, PR, then CI, gate, issues and hotspots through the API (CLAUDE.md section 6), on the exact head commit. Merge with `--match-head-commit`.
- Never print `.env` or tokens. Do not pull or switch branches in `~/mutant-night` while a real run is going.

## night2
`~/nightshift-runs/night2/` is ready (both cached Stryker reports are in `saboteur/`). The fork clone `~/nightshift-targets/picomatch` must stay at `b99e160`: do not pull it, the cache belongs to that commit. If steps 1 to 3 add settings, add them here. Follow RUN-CHECKLIST section A, then start it in the background from `~/mutant-night` on updated main:
```sh
bash -c '. ~/nightshift-runs/env.sh; export NIGHT_RUNS_DIR=$HOME/nightshift-runs/night2; exec caffeinate -dimsu env WATCHDOG_RESTART_MS=30000 WATCHDOG_MAX_RESTARTS=1000 TIRION_PROVIDER_PROFILE=claude-plan TIRION_BASE_MODEL=claude-sonnet-5-6 TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 AUTO_MERGE=1 COACH=1 ANCHOR_MINUTES=15 GATE6_TIMEOUT_MS=1800000 node bin/watchdog.ts --real' > ~/nightshift-runs/night2/watchdog.out 2>&1
```
Watch until the first accepted test and the first `anchor: pushed` line, then leave it alone. Nobody may answer or touch anything for 6 hours. The latest sensible start is Wed about 15:00.

## Why this order (scoring)
- 25 Tirion and SonarQube, 25 Omega, 20 the two together (tie-breaker), 20 "would a real team leave this running", 10 video. "Best" for the 20: agents hand every code change to Tirion, and nothing gets merged until SonarQube passes it. Auto-merge completes that.
- The rival to beat is `swiftbotlabs/night-shift`: a 6 h 20 min run on axios, 3 kills resumed, 8 fixes, a finished video, and SonarQube feedback to Tirion. We are ahead on the deterministic Auditor, tests proven against a planted bug, and the hash-chained log. We are behind on results.

## Review before night2 (Dec 22, 23:30)

An independent read-only review found no code change needed before the run. `~/nightshift-runs/start-night2.sh` runs the night2 command with readiness checks. The longer restart wait and higher restart limit let the crew outlast an outage of GitHub or the network.

If `crew died` repeats with `index.lock` in the output, a kill left a stale git lock: stop and restart the run while there is time.

Aryaman approved these on Dec 23, 02:40, to start once night2 has ended and been checked:
1. `src/git/worktree.ts`: delete a stale `index.lock` when a worktree is reused.
2. `src/agents/auditor.ts`: run gates 1 and 2 again just before the commit, because files written while the tests run are committed unchecked.
3. `src/agents/auditor.ts` gate 2: reject new tests that read the source file (`readFileSync`, `child_process`). Search the PRs merged by night2 for these.
4. README: prompts go to 32; `verify-log` alone does not notice lines cut off the end, only the comparison with the pushed head does.
5. SonarQube has rejected no test so far (59 accepted in day1h and short1). Say "nothing merges without it", not "it catches bad tests", unless night2 shows a rejection.
6. Found during night2: some Tirion calls exit 1 with "non-interactive prompt requested permission". Most recover on the next attempt, but mutant 12737993 used all 3 and went stuck. Find out which permission it asks for. Do not switch to a mode that allows everything.
7. Found during night2: most stuck mutants are ones the Hunter calls equivalent. Check a sample by hand before the README or report repeats that claim.

Not a problem: with no network Tirion exits 1 with "provider stream failed", which the Hunter already treats as temporary (tried on Dec 22).

## Kill page (approved Dec 23, only after every fix above)

A public page where anyone can kill the practice crew (`--seed-fake`, no real agents) and watch it resume.

- Shows the live log, a Kill button, a kill counter and "tests accepted twice: 0", counted from the log. Do not write "steps repeated: 0": a kill during a Tirion attempt repeats that attempt.
- Labelled as a demo, next to a replay of the real night2 log.
- Runs on a small always-on server, never on Aryaman's Mac, with none of our keys on it. Aryaman creates the hosting account.
- Limit the clicks so one person cannot keep the crew dead. The button takes no input beyond the click.
- No public Kill button on a real crew: it uses the Claude plan and merges into the fork.
- Built by Tirion. If it does not work by 15:00 on Dec 23, drop it. The video, README and submission come first.

## night2 result (checked Dec 23, 06:00 to 06:30)

- 00:00 to 06:00 on `lib/parse.js`, unattended. 168 accepted, 168 merged, none twice, 0 rejected, 1 sent back (Coach advised, next try accepted), 22 stuck, 1 still in the audit at the deadline (PR 217, GitHub never started its scan).
- 23 kills by Insomnia, 23 resumes. `verify-log` OK, 1628 events, head 29f7d4e97c23, equal to the head pushed to `runs/2026-12-22-night2`. No crew left, but 3 probe scripts Tirion had started were still running, each on a full core (stopped at 06:44, prompt 35).
- Mutants of `lib/parse.js` caught: 1518 of 2023 (75.0%) before, 1686 of 2023 (83.3%) after.
- All 168 PRs add exactly one new test file. None reads source files, starts processes, skips or uses `.only`. The fork's master passes its 2200 tests in a fresh copy, and `lib/` is unchanged.
- Stuck: 20 claimed equivalent, 2 lost to permission stops. 14 of the 20 confirmed by reading the code. A comparison on 25,000 random patterns showed no difference for any of the 22, but that check only notices 10 of 40 known-caught mutants, so it is weak evidence. Do not write "impossible to catch"; write "the Hunter judged them equivalent".
- Cause of the permission stops: Tirion deletes its own probe scripts with `rm`, which `fail-on-ask` refuses (15 of 16 stops). Prompt 34.
- `events.jsonl` has one absolute home path (its last line, `report.written`). It cannot be edited without breaking the hash chain. Ask Aryaman before publishing it to `runs/night2/`.

Fixes done and merged on Dec 23, each with CI and SonarQube green and 0 issues; main passes 368 tests:
- PR 29 (prompt 33): gates 1 and 2 again before the commit, no source-reading tests, stale git lock cleared.
- PR 30 (prompts 34, 34b): lost log lines restored once after a crash, the Hunter told not to delete files or use command substitution, README corrections. Whether the prompt rules end the permission stops is only known after another real run.
- PR 31 (prompt 35): commands an orphaned Tirion left running are killed. Tried with a real Tirion: 1 process left before, 0 after.

Now waiting for Aryaman, nothing is running. To decide: which extras (`docs/PLANNED.md`; proposed order: crash at every save, README numbers, Job A, Auditor self-scan, kill page) and whether to publish night2's log with the home path in it. Stop building at 16:00.

Working notes: run long checks under `caffeinate -is`, because the Mac sleeps otherwise and time-limited tests fail. The suite is fastest in three parallel parts: every file but `watchdog.test.ts`, then that file with `--test-name-pattern chaos` and with `--test-skip-pattern chaos`. Tirion's sandbox blocks `/bin/ps`, so it cannot run `test/tirion-runner.test.ts` itself.
