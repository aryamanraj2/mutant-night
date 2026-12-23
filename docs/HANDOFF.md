# Orchestrator handoff (Wed Dec 23, about 12:45 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md, then this file, docs/STATUS.md and docs/PLANNED.md. Tirion writes all product code; you write only in `docs/`. **Submission deadline: today, Wed Dec 23, 11:59 PM IST. Stop building at 16:00.**

Where CLAUDE.md is older, this file is right: sections 4 and 9 describe Dec 19, and the orchestrator now runs Tirion headless itself and merges PRs itself.

## Where things stand
- The 6-hour run (night2) is done and checked: numbers below. We can qualify on it.
- Main has PRs 1 to 31, 368 tests pass, no open PRs, nothing is running.
- Fixed since night2: PR 29 (Auditor holes, stale git lock), PR 30 (log lines lost in a crash, prompt rules against permission stops, README corrections), PR 31 (commands left running by a killed Tirion).
- Not proven: these fixes have not been in a real run together, and only a real run shows whether the prompt rules end the permission stops.

## What Aryaman decided
- The orchestrator merges a PR once its own checks, CI and the SonarQube gate are green on that exact commit.
- A friend designs the morning report. Do not build the report or the voice note. Leave `~/mn-report` and `~/mn-voice` alone: they hold uncommitted work.
- If a message is a question or an idea, answer it. Start new kinds of work only after a clear yes. Do not be a yes man.
- Coach and Hunter use Tirion on `claude-plan` / `claude-sonnet-5-6`. No Gemini. Leave Bedrock alone; Aryaman is handling it.
- Job A yes; Job B and a named Omega agent for it not now. The kill page only with the practice crew.
- Replies: short, plain English. Verdict, next step, what they must do by hand. Use they/them for people unless told otherwise.

## Do next, in order
Proposed to Aryaman, who said the work starts with the new orchestrator. Their first message to you says what is approved; if it does not name the builds, ask before starting one.

1. **Crash at every save** (PLANNED.md, self-check A). The log-line gap it names is already fixed. Start a prompt (36) for a test or script: run a small practice crew once and count its saves, then for each save N run again, SIGKILL there, restart, and compare the end state with the crash-free run. Claim only "every save point in the practice crew", with our own count.
2. **README numbers**, through Tirion: the results table (still TBD) from night2 below, and next steps. The line that says the log is in `runs/` depends on the open question below.
3. **Job A** (PLANNED.md). Needs bash 5, which was not installed at 12:45 (`brew install bash`, by Aryaman).
4. **Kill page** (below), only if Aryaman prefers it to Job A. Dropped if it does not work by 15:00.
5. Auditor self-scan (PLANNED.md, self-check B): recommended to skip today.
6. After 16:00: a short real run with all fixes, also for filming the pull-the-plug clip. Ask first. **Do not use `lib/parse.js` or `lib/picomatch.js` with a fresh runs dir:** it would start with mutants whose tests are already on the fork's master, and those PRs conflict. `lib/scan.js` has never been used; it needs a Stryker scan first (no cached report, duration not measured). Follow RUN-CHECKLIST section A and copy the settings from `~/nightshift-runs/start-night2.sh`.
7. Merge the friend's report when it is ready, before filming. Make night2's report again with it, on a copy of the run folder.
8. Demo video from `docs/DEMO.md`. Update it first: night2 instead of night1, second chances and the Coach, close the terminal instead of `kill -9`, and not "nothing runs twice" (say "no test accepted twice"). Good clip: mutant 2ac6e4c4, sent back, Coach's advice at 02:27, accepted at 02:29 (fork PR 119).
9. Drafts for the feedback form (required) and the X and LinkedIn posts, then submit. Then `gh workflow enable test.yml --repo aryamanraj2/picomatch`.

**Open question for Aryaman:** may night2's `events.jsonl`, `night-shift.log` and `morning-report.html` go into the public repo under `runs/night2/`? The last log line has a path with their Mac username, and removing it breaks the hash chain. No answer yet, so do not publish it.

By hand, Aryaman: `brew install bash`; ask the friend when the report is ready; the feedback form; star Omega; check that everyone is registered on the hackathon page; optional Discord webhook. Future AGI keys: the account is on a waitlist, so there are no traces.

## night2 result (checked Dec 23, 06:00 to 06:30)

- 00:00 to 06:00 on `lib/parse.js`, unattended. 168 accepted, 168 merged, none twice, 0 rejected, 1 sent back (Coach advised, next try accepted), 22 stuck, 1 still in the audit at the deadline (PR 217, GitHub never started its scan).
- 23 kills by Insomnia, 23 resumes. `verify-log` OK, 1628 events, head 29f7d4e97c23, equal to the head pushed to `runs/2026-12-22-night2`. No crew left, but 3 probe scripts Tirion had started were still running, each on a full core (stopped at 06:44, prompt 35).
- Mutants of `lib/parse.js` caught: 1518 of 2023 (75.0%) before, 1686 of 2023 (83.3%) after.
- All 168 PRs add exactly one new test file. None reads source files, starts processes, skips or uses `.only`. The fork's master passes its 2200 tests in a fresh copy, and `lib/` is unchanged.
- Stuck: 20 claimed equivalent, 2 lost to permission stops. 14 of the 20 confirmed by reading the code. A comparison on 25,000 random patterns showed no difference for any of the 22, but that check only notices 10 of 40 known-caught mutants, so it is weak evidence. Do not write "impossible to catch"; write "the Hunter judged them equivalent".
- Cause of the permission stops: Tirion deletes its own probe scripts with `rm`, which `fail-on-ask` refuses (15 of 16 stops). Prompt 34.
- `events.jsonl` has one absolute home path (its last line, `report.written`). It cannot be edited without breaking the hash chain. Ask Aryaman before publishing it to `runs/night2/`.

What we may say: SonarQube has rejected no test in any run, so say "nothing merges without it", not "it catches bad tests".

## Kill page (approved Dec 23 for after the fixes, which are now done)

A public page where anyone can kill the practice crew (`--seed-fake`, no real agents) and watch it resume.

- Shows the live log, a Kill button, a kill counter and "tests accepted twice: 0", counted from the log. Do not write "steps repeated: 0": a kill during a Tirion attempt repeats that attempt.
- Labelled as a demo, next to a replay of the real night2 log.
- Runs on a small always-on server, never on Aryaman's Mac, with none of our keys on it. Aryaman creates the hosting account.
- Limit the clicks so one person cannot keep the crew dead. The button takes no input beyond the click.
- No public Kill button on a real crew: it uses the Claude plan and merges into the fork.
- Built by Tirion. If it does not work by 15:00 on Dec 23, drop it. The video, README and submission come first.

## Running Tirion
```sh
cd ~/mutant-night && git worktree add ~/mn-<name> -b <branch> main
cp -Rc ~/mutant-night/node_modules ~/mn-<name>/node_modules    # a real copy, not a symlink
cd ~/mn-<name> && caffeinate -is tirion --prompt "Read docs/prompts/NN-x.md and carry out that task exactly as written. node_modules is inside this workspace; read Omega's types with relative paths, and never read outside this folder. Leave changes uncommitted. Never open .env or .env.example, never use the network from the shell, never run rm, mv, git checkout, git restore, git stash, git reset or git clean, and run each verify command as its own plain command without command substitution." --format result-json --prompt-permission-mode fail-on-ask --build-provider-profile claude-plan --build-base-model claude-sonnet-5-6 --reasoning-effort high > <scratch>/tNN.json 2>&1
```
- Commit the prompt on main before making the worktree. Copy the constraints from a recent prompt, such as `docs/prompts/35-kill-orphan-children.md`.
- Run it in the background. Under `fail-on-ask` it stops at the first permission request: reading outside the folder (a symlinked node_modules counts), `.env.example`, network, deleting or overwriting from the shell, command substitution. Read the exit code in the output; the background task's own "exit code 0" is only the wrapper.
- To continue a session: `tirion --resume sess_<id> --prompt "..."` with the same flags. Not `--session-id`.
- Its sandbox blocks `/bin/ps`, so it cannot run `test/tirion-runner.test.ts` itself. That is why the build of prompt 35 stopped at the end; the code was complete.
- SonarQube's MCP tools are not available in headless builds; SonarQube is checked on the PR.

## Checking and merging
- Read the whole diff. Run typecheck and the suite with a clean home, under `caffeinate -is`: the Mac sleeps otherwise and time-limited tests fail. Fastest as three commands at the same time: every test file but `watchdog.test.ts`, then that file with `--test-name-pattern chaos`, and with `--test-skip-pattern chaos`:
  `H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H caffeinate -is node --test <files>`
- Try the change for real where possible, not only through its tests.
- Commit only the named files with the prompt's message, **no AI trailers** in commits or PRs. Push, open the PR, wait for both checks, then run `~/nightshift-runs/prcheck.sh <pr>`: gate, conditions, issues and hotspots, and the analysed commit must be the head. Merge with `--match-head-commit`.
- Never print `.env` or tokens. Never open upstream PRs. Do not pull the clone `~/nightshift-targets/picomatch` (it stays at `b99e160`), and do not change `~/nightshift-runs/night2`; work on copies.
- Do not pull or switch branches in `~/mutant-night` while a real run is going.

## Scoring
- 25 Tirion and SonarQube, 25 Omega, 20 the two together (tie-breaker), 20 "would a real team leave this running", 10 video. Extra prizes for the best morning report and the best X post.
- Known rival: `swiftbotlabs/night-shift`, a 6 h 20 min run on axios with 3 kills resumed, 8 fixes and a finished video (seen before Dec 23). We have more kills, more accepted tests, a deterministic Auditor and a hash-chained log. We do not have a video yet.
