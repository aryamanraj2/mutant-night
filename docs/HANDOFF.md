# Orchestrator handoff (Tue Dec 22, 18:30 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md fully, then docs/STATUS.md, then this file. Tirion writes all product code; you write only in `docs/`. **Submission deadline: Wed Dec 23, 11:59 PM IST.** We do not have a 6-hour run or a video yet, and we cannot qualify without both.

## What Aryaman decided
- Build the Omega changes one at a time, each by Tirion on Sonnet 5.6, before night2: second chances, auto-merge, Coach, memory. All four are merged.
- The orchestrator merges a PR itself once its own checks, CI and the SonarCloud gate are green on that exact commit (Aryaman asked for this).
- Aryaman's friend designs the morning report. Do not build the report or the voice note. Tirion's half-finished work from prompts 23 and 24 is uncommitted in `~/mn-report` and `~/mn-voice`; leave it there.
- Aryaman was annoyed once when a build was started from a question. If a message is a question or an idea, answer it; start new kinds of work only after a clear yes.
- Replies: short, plain English, no jargon. Verdict, next step, what they must do by hand.

## State (Tue Dec 22, 18:30)
- Main has PR #19 to #27. 350 tests, 98.8% coverage. No run and no build is active.
- #21: closing the terminal or killing the watchdog stops the old crew; one watchdog and one crew per runs dir (SQLite locks).
- #22: Omega's tool journal is keyed by the mutant alone; Tirion, Stryker and the target's tests no longer see our tokens (`src/agents/child-env.ts`).
- #23: second chances. The Auditor sends a failed test back to the Hunter with the reason (`HUNT_MAX_SEND_BACKS`, default 2), including failed SonarQube conditions and issues. A SonarQube timeout still rejects.
- #24: auto-merge (`AUTO_MERGE=1`). Squash-merges into the fork's master after SonarQube passed that exact commit. Every test goes in its own new file. A PR that already conflicts cannot be analysed and is rejected; if only the merge fails, the mutant stays accepted.
- #25: the Coach (`COACH=1`), an Omega agent whose model is Tirion on the Hunter's profile. Also fixed relative runs dirs, which had stopped Tirion from starting.
- #26: the Coach's memory (`lessons.db` in the runs dir, Omega's `SqliteMemoryStore`).
- #27: `.env.example` and README match the code. The README results table is still TBD.
- **None of #21 to #26 has run in a full real run** (real Tirion, fork and SonarQube together). Only the Coach and its memory had live calls on real mutants. Auto-merge has never done a real merge.
- night1 (Dec 22, 13:17 to 14:54) was stopped: 0 accepted. Cause: mostly the Hunter's model (`gpt-6-luna` 2 of 6, Sonnet 5.6 6 of 6 on the same mutants), plus a SonarCloud Automatic Analysis outage. The fork now scans from its own GitHub Actions workflow (`sonar.yml`), and Automatic Analysis is off.
- Scratch tests against the fork clone: the Coach's `input` makes a worktree, which resets an existing local `mutant/<key>` branch to the base commit. Use a mutant without a branch, or a copy of the clone.

## Do next, in order
Steps 1 to 4 (auto-merge, Coach, memory, settings and README) are done. **Aryaman asked to stop here: ask before step 5 and before step 6.**
5. **Short real test** (30 to 60 minutes) on updated main, in its own runs dir, with `AUTO_MERGE=1 COACH=1` and `TARGET_FILE=lib/picomatch.js`: a mutant whose test is already merged conflicts in a later run, so night2 needs `lib/parse.js` untouched. Must show: accepted tests, gate 6 working on a mutant branch, at least one send-back, a merge, and the terminal closed once while Tirion is mid-task, then a restart that resumes.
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
bash -c '. ~/nightshift-runs/env.sh; export NIGHT_RUNS_DIR=$HOME/nightshift-runs/night2; exec caffeinate -dimsu env TIRION_PROVIDER_PROFILE=claude-plan TIRION_BASE_MODEL=claude-sonnet-5-6 TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 AUTO_MERGE=1 COACH=1 ANCHOR_MINUTES=15 GATE6_TIMEOUT_MS=1800000 node bin/watchdog.ts --real' > ~/nightshift-runs/night2/watchdog.out 2>&1
```
Watch until the first accepted test and the first `anchor: pushed` line, then leave it alone. Nobody may answer or touch anything for 6 hours. The latest sensible start is Wed about 15:00.

## Why this order (scoring)
- 25 Tirion and SonarQube, 25 Omega, 20 the two together (tie-breaker), 20 "would a real team leave this running", 10 video. "Best" for the 20: agents hand every code change to Tirion, and nothing gets merged until SonarQube passes it. Auto-merge completes that.
- The rival to beat is `swiftbotlabs/night-shift`: a 6 h 20 min run on axios, 3 kills resumed, 8 fixes, a finished video, and SonarQube feedback to Tirion. We are ahead on the deterministic Auditor, tests proven against a planted bug, and the hash-chained log. We are behind on results.
