# Orchestrator handoff (Wed Dec 23, 14:25 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md, then this file, docs/STATUS.md and docs/DEMO.md. Tirion writes all product code; you write only in `docs/`. **Submission deadline: today, Wed Dec 23, 11:59 PM IST. Stop building at 16:00** (Aryaman's rule; only they can move it).

Where CLAUDE.md is older, this file is right: sections 4 and 9 describe Dec 19, and the orchestrator now runs Tirion headless itself and merges PRs itself.

## Where things stand
- Everything Aryaman approved is merged: crash at every save (PR 32, 211 of 211 crashes recovered, runs in CI), readable log line (PR 34), README results and `runs/night2/` (PR 33), Job A (PR 35). Main has 398 passing tests. No open PRs, nothing is running.
- The 6-hour run (night2) is done, checked and published. We can qualify on it.
- Not done: the morning report design, the demo video, the feedback form, the posts, the submission.
- Not proven: the fixes since night2 (PRs 29, 30, 31, 34) have not been in a real run together.

## What Aryaman decided
- The orchestrator merges a PR once its own checks, CI and the SonarQube gate are green on that exact commit.
- **Changed at 14:15: the friend's report is not coming, we build the morning report ourselves.** This replaces "leave `~/mn-report` and `~/mn-voice` alone". Aryaman asked for this handover first. The voice note was not mentioned: ask before building it.
- If a message is a question or an idea, answer it. Start new kinds of work only after a clear yes. Do not be a yes man.
- Tirion runs on `claude-plan` / `claude-sonnet-5-6` with high effort for builds. The crew's own Hunter and Coach calls pass no effort level; Aryaman knows, unchanged. No Gemini. Leave Bedrock alone.
- Ask before any real run and before the kill page.
- Replies: short, plain English. Verdict, next step, what they must do by hand. Use they/them for people unless told otherwise.

## Do next, in order
1. **Morning report** (below). Aim to merge by 15:45.
2. **`docs/DEMO.md`**: rewrite for night2. It still shows night1, 20 prompts and PRs 1 to 18. Close the terminal instead of `kill -9`; say "no test accepted twice", not "nothing runs twice". Add second chances and the Coach, the crash sweep, Job A, and SonarQube stopping PR 35 with 5 security findings until the cause was fixed. Good clip: mutant 2ac6e4c4, sent back at 02:27, Coach's advice, accepted at 02:29 (fork PR 119). Aryaman records, 3 minutes at most.
3. **Drafts**: the feedback form (required), the X post and the LinkedIn post. Aryaman sends them and submits.
4. **Optional, ask first: a real run of about 1 hour** with all fixes, also for filming the pull-the-plug clip. Do not use `lib/parse.js` or `lib/picomatch.js` with a fresh runs dir: it would start with mutants whose tests are already on the fork's master, and those PRs conflict. `lib/scan.js` has never been used; it needs a Stryker scan first (no cached report, duration not measured). Follow RUN-CHECKLIST section A and copy the settings from `~/nightshift-runs/start-night2.sh`. It uses the Claude plan and merges tests into the fork. For the clip alone, the practice crew (`--seed-fake`) needs neither.
5. **After submitting**: `gh workflow enable test.yml --repo aryamanraj2/picomatch`.
6. Skip unless asked: the kill page (dropped after 15:00) and the Auditor self-scan.

By hand, Aryaman: star Omega; check that everyone is registered on the hackathon page; optional Discord webhook. Future AGI keys: the account is on a waitlist, so there are no traces.

## Morning report: what exists and what is missing
- Spec: `docs/prompts/23-report-page.md`. A Tirion build of it was stopped on Dec 22 and lies uncommitted in `~/mn-report` (branch `feat/report-page`, based on `cc24876`): new `awards.ts`, `chart.ts`, `escape.ts`, `time.ts`, and changes to `data.ts`, `html.ts` and the report tests. In a copy, 93 of its 95 report tests pass. Failing: "each award appears when the log has its data" and "the masthead gives the local date and shift".
- Tried in a copy on the real night2 data: it renders, and the look is good (big "Good morning.", one orange headline, a timeline with the 23 kills, dark and light).
- Moving it to today's main gives 4 small conflicts, in `data.ts`, `html.ts` (2) and `test/report-html.test.ts`. Main has since gained `hhmm()` (the draft's `localTime` replaces it), `sentBack` and other test wording. Keep main's `sentBack`.
- Way to do it: new worktree from main; bring the draft over with `git -C ~/mn-report diff --binary > <patch>`, `git apply --3way <patch>`, and copy the 5 untracked files. Then a new prompt 41 for Tirion: resolve the conflicts, fix the two tests, and close the gaps below. Tirion resolves the conflicts, not you.
- Gaps seen on night2 (put these in prompt 41):
  1. "The Auditor refused nothing" is not the whole truth: one test was sent back, the Coach advised, and the next try was accepted. Tell that story with times and the PR link; it is the best one of the night.
  2. The chart draws 168 circles as one orange bar. Use counts per 15 minutes. The kill lines run through the lane labels.
  3. "The bug nobody would have caught" shows an emptied block at line 33 without its original code, so there is no before and after. Prefer a mutant whose original is known and short.
  4. "Restarts: 0" next to "Resumes: 23" reads like an error. Show kills and resumes only, unless the watchdog restarted a crew for another reason.
  5. Each stuck mutant repeats the same advice; say it once above the list. The 2 mutants lost to permission stops were not judged equivalent and need their own wording: Tirion was stopped, nobody has looked yet.
  6. Leave the cross-examination out of the page: it is not in the log. The README has it.
- Every number must come from the store or the log. Nothing may say "impossible to catch" or that SonarQube rejected tests.
- Check it on a copy: put `state.db` and `events.jsonl` from `~/nightshift-runs/night2` in a new folder and run `NIGHT_RUNS_DIR=<copy> TARGET_DIR=<picomatch checkout> node bin/report.ts` with no Discord webhook and no `--log`. To see it, `qlmanage -t -s 1600 -o <out folder> <file>` works; Brave did not take headless screenshots. Look at a phone width too.
- `runs/night2/morning-report.html` is the page the crew wrote at 06:00. Add the new one next to it under another name and say that it was made later from the same log.
- Voice note: `~/mn-voice` has `src/report/voice.ts` and tests (19 of 20 pass; "one of everything is singular" fails). Spec: prompt 24. It is not connected to the report.

## night2 result (checked Dec 23, 06:00 to 06:30)

- 00:00 to 06:00 on `lib/parse.js`, unattended. 168 accepted, 168 merged, none twice, 0 rejected, 1 sent back (Coach advised, next try accepted), 22 stuck, 1 still in the audit at the deadline (PR 217, GitHub never started its scan).
- 23 kills by Insomnia, 23 resumes. `verify-log` OK, 1628 events, head 29f7d4e97c23, equal to the head pushed to `runs/2026-12-22-night2`. No crew left, but 3 probe scripts Tirion had started were still running, each on a full core (stopped at 06:44, prompt 35).
- Mutants of `lib/parse.js` caught: 1518 of 2023 (75.0%) before, 1686 of 2023 (83.3%) after.
- All 168 PRs add exactly one new test file. None reads source files, starts processes, skips or uses `.only`. The fork's master passes its 2200 tests in a fresh copy, and `lib/` is unchanged.
- Stuck: 20 claimed equivalent, 2 lost to permission stops. 14 of the 20 confirmed by reading the code. A comparison on 25,000 random patterns showed no difference for any of the 22, but that check only notices 10 of 40 known-caught mutants, so it is weak evidence. Do not write "impossible to catch"; write "the Hunter judged them equivalent".
- Cause of the permission stops: Tirion deletes its own probe scripts with `rm`, which `fail-on-ask` refuses (15 of 16 stops). Prompt 34.
- Published with Aryaman's yes in `runs/night2/` (log, readable log, report). The log's last line holds one absolute home path; it cannot be edited without breaking the hash chain.
- Job A on the 168 accepted tests: 34 confirmed by bash, 12 differ by a known picomatch rule, 0 may lock in a bug, 122 not checkable (72 never ask a match question, 50 ask one bash reads differently). Do not say all 168 are proven right.

What we may say: SonarQube has rejected no test in any run, so say "nothing merges without it", not "it catches bad tests".

## Running Tirion
```sh
cd ~/mutant-night && git worktree add ~/mn-<name> -b <branch> main
cp -Rc ~/mutant-night/node_modules ~/mn-<name>/node_modules    # a real copy, not a symlink
cd ~/mn-<name> && caffeinate -is tirion --prompt "Read docs/prompts/NN-x.md and carry out that task exactly as written. node_modules is inside this workspace; read Omega's types with relative paths, and never read outside this folder. Leave changes uncommitted. Never open .env or .env.example, never use the network from the shell, never run rm, mv, git checkout, git restore, git stash, git reset or git clean, and run each verify command as its own plain command without command substitution." --format result-json --prompt-permission-mode fail-on-ask --build-provider-profile claude-plan --build-base-model claude-sonnet-5-6 --reasoning-effort high > <scratch>/tNN.json 2>&1
```
- Commit the prompt on main before making the worktree. Copy the constraints from a recent prompt, such as `docs/prompts/35-kill-orphan-children.md`.
- Run it in the background. Under `fail-on-ask` it stops at the first permission request: reading outside the folder (a symlinked node_modules counts), `.env.example`, network, deleting or overwriting from the shell, command substitution. Read the exit code in the output; the background task's own "exit code 0" is only the wrapper.
- To continue a session: `tirion --resume sess_<id> --prompt "..."` with the same flags. Not `--session-id`. A resumed session finishes a small fix in 1 to 2 minutes.
- Its sandbox blocks `/bin/ps`, so it cannot run `test/tirion-runner.test.ts` itself. That is why the build of prompt 35 stopped at the end; the code was complete.
- SonarQube's MCP tools are not available in headless builds; SonarQube is checked on the PR.

## Checking and merging
- Read the whole diff. Run typecheck and the suite with a clean home, under `caffeinate -is`: the Mac sleeps otherwise and time-limited tests fail. Fastest as three commands at the same time: every test file but `watchdog.test.ts`, then that file with `--test-name-pattern chaos`, and with `--test-skip-pattern chaos`:
  `H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H caffeinate -is node --test <files>`
- CI takes 7 to 11 minutes since the crash sweep was added. SonarQube fails a PR when a path or program comes from a command line argument (S8701, S8707): take them from settings, as the other commands do.
- Try the change for real where possible, not only through its tests.
- Commit only the named files with the prompt's message, **no AI trailers** in commits or PRs. Push, open the PR, wait for both checks, then run `~/nightshift-runs/prcheck.sh <pr>`: gate, conditions, issues and hotspots, and the analysed commit must be the head. Merge with `--match-head-commit`.
- Never print `.env` or tokens. Never open upstream PRs. Do not pull the clone `~/nightshift-targets/picomatch` (it stays at `b99e160`), and do not change `~/nightshift-runs/night2`; work on copies.
- Do not pull or switch branches in `~/mutant-night` while a real run is going.

## Scoring
- 25 Tirion and SonarQube, 25 Omega, 20 the two together (tie-breaker), 20 "would a real team leave this running", 10 video. Extra prizes for the best morning report and the best X post.
- Known rival: `swiftbotlabs/night-shift`, a 6 h 20 min run on axios with 3 kills resumed, 8 fixes and a finished video (seen before Dec 23). We have more kills, more accepted tests, a deterministic Auditor and a hash-chained log. We do not have a video yet. The report prize asks for "honest, useful, fun; shows rejections, not just wins".
