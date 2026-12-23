# Orchestrator handoff (Wed Dec 23, 17:35 IST)

You are the orchestrator for Mutant Night (Night Shift hackathon). Read CLAUDE.md, then this file, docs/STATUS.md and docs/DEMO.md. **Submission deadline: today, Wed Dec 23, 11:59 PM IST. No new building after 20:30** (Aryaman's decision at 15:05; it replaces the 16:00 stop).

**Today only, Aryaman made Claude Code the builder of the morning report and its two apps**, because they need a real screen and a simulator. Tirion wrote everything else, and the README says who wrote what. For any other product code the old rule holds: Tirion writes it.

Where CLAUDE.md is older, this file is right: sections 4 and 9 describe Dec 19, and the orchestrator now runs Tirion headless itself and merges PRs itself.

## Where things stand
- Merged: everything up to PR 35; PR 36, the morning report in lights (`night.json` at the end of every shift, the page, `bin/feed.ts` for the live state); PR 37, `apps/Lights` (shared Swift), `apps/notch` (Mac), `apps/phone` (iPhone, Lock Screen, Dynamic Island), `bin/serve.ts`; PR 38, the gate 4 bracket fix; PR 39, the README for judges and the recount; PR 40, the project page.
- The project page is live: https://aryamanraj2.github.io/mutant-night/ (GitHub Pages, `main`, root). `index.html` is built by `node bin/site.ts` from `runs/night2/night.json` and `recount.json`; never edit it by hand. Its code is in `src/site/`. Tirion built the first version, Claude Code redesigned it.
- The design language that the page, the apps and the video share is in `docs/VIDEO.md`.
- Recordings and stills: `~/Movies/mutant-night/`.
- The 6-hour run (night2) is done, checked and published. We can qualify on it.
- Not done: the demo video, the feedback form, the posts, the submission. Aryaman records, posts and submits.
- **GitHub starts no scan on the picomatch fork** since 00:16 UTC on Dec 23 (PRs 217 and 218); closing and reopening PR 218 did not help. A scan from this Mac works: `~/nightshift-runs/drill3-scan.sh` runs Sonar's scanner (`@sonar/scan` 5.1.0) with the settings of the fork's `sonar.yml`.
- Not proven: the fixes since night2 (PRs 29, 30, 31, 34) have not been in a real run together.

## What Aryaman decided
- The orchestrator merges a PR once its own checks, CI and the SonarQube gate are green on that exact commit.
- **15:05: the report is the lights.** 505 bugs, 505 lights, in file order. White is caught, amber needs you, dark is still open. When the crew dies the lit ones become outlines and come back as they were. The page, the notch and the phone read the same `night.json`. If time runs short, drop the phone, then the notch, never the page.
- Do not feature fork PR 86 or the line 33 mutant in highlights, screenshots or video.
- The design study `~/mn-design/lights.html` was not on this Mac. The report was built from the written plan.
- If a message is a question or an idea, answer it. Start new kinds of work only after a clear yes. Do not be a yes man.
- Tirion runs on `claude-plan` / `claude-sonnet-5-6` with high effort for builds. The crew's own Hunter and Coach calls pass no effort level; Aryaman knows, unchanged. No Gemini. Leave Bedrock alone.
- Ask before any real run and before the kill page.
- Replies: short, plain English. Verdict, next step, what they must do by hand. Use they/them for people unless told otherwise.

## Do next, in order
1. The project page is done: the judges' guide and the handwritten notes are PR 42, a small drawing fix is PR 43. No new building after 20:30.
2. The video, in a new session: Aryaman installs the libraries first. The voice is in `~/Movies/mutant-night/voice/`, ten files in order, and `script.md` there has the words Aryaman really says, the clip for each file and what to watch out for. The clips are in `~/Movies/mutant-night/`, and `CLIPS.md` there says what each one shows at which second and what we may claim. Do not use `old-page/`. Edit in the style of `docs/VIDEO.md`, 3 minutes or less. Put "practice crew", "drill", "simulator" and "sped up" on screen where they apply. Drafts for the form and both posts are in `docs/SUBMISSION.md`.
3. No real run is needed before the deadline: the 1-hour run was stopped and not restarted. The pull-the-plug clip uses the practice crew, labelled on screen, and night2's log.
4. **After submitting**: `gh workflow enable test.yml --repo aryamanraj2/picomatch`.

By hand, Aryaman: star Omega; check that everyone is registered on the hackathon page; optional Discord webhook. Future AGI keys: the account is on a waitlist, so there are no traces.

## Morning report: how it fits together
- `src/report/night.ts` builds the night from the store and the log. `bin/report.ts` writes `night.json` and `morning-report.html`. Optional files in the runs dir: `cross-examination.txt`, `best-catch.json`.
- `src/report/lights.ts` is the picture as a pure function of time. `apps/Lights/Sources/Lights/Reel.swift` is the same maths in Swift. `test/apps-golden.test.ts` holds both to the same answers: after a change run it with `UPDATE_GOLDEN=1`, then `swift test` in `apps/Lights`.
- `src/report/live.ts` decides what the notch shows during a shift. It looks at the crew's lock, so a kill by hand shows too.
- To see it: copy `state.db`, `events.jsonl`, `cross-examination.txt` and `best-catch.json` of night2 to a new folder, then `NIGHT_RUNS_DIR=<copy> TARGET_DIR=$HOME/nightshift-targets/picomatch node bin/report.ts`.
- `runs/night2/morning-report.html` is the page the crew wrote at 06:00. `morning-report-lights.html` next to it was made later and says so. `node bin/site.ts` keeps its lights in step with `src/report/panel.ts` and puts the film (`docs/site/morning.mp4`) under them; its words and data stay as they were.
- `~/mn-report` (the older Tirion draft) and `~/mn-voice` (voice note) are not used. Leave them.

## night2 result (checked Dec 23, 06:00 to 06:30)

- 00:00 to 06:00 on `lib/parse.js`, unattended. 168 accepted, 168 merged, none twice, 0 rejected, 1 sent back (Coach advised, next try accepted), 22 stuck, 1 still in the audit at the deadline (PR 217, GitHub never started its scan).
- 23 kills by Insomnia, 23 resumes. `verify-log` OK, 1628 events, head 29f7d4e97c23, equal to the head pushed to `runs/2026-12-22-night2`. No crew left, but 3 probe scripts Tirion had started were still running, each on a full core (stopped at 06:44, prompt 35).
- Mutants of `lib/parse.js` caught: 1518 of 2023 (75.0%) before, 1686 of 2023 (83.3%) after, counting only the bugs the crew hunted. Full recount on Dec 23: the 168 tests catch 355 of the 505, so 1873 of 2023 (92.6%). Details in `runs/night2/recount.txt`.
- All 168 PRs add exactly one new test file. None reads source files, starts processes, skips or uses `.only`. The fork's master passes its 2200 tests in a fresh copy, and `lib/` is unchanged.
- Stuck: 20 claimed equivalent, 2 lost to permission stops. 14 of the 20 confirmed by reading the code. A comparison on 25,000 random patterns showed no difference for any of the 22, but that check only notices 10 of 40 known-caught mutants, so it is weak evidence. Do not write "impossible to catch"; write "the Hunter judged them equivalent".
- Cause of the permission stops: Tirion deletes its own probe scripts with `rm`, which `fail-on-ask` refuses (15 of 16 stops). Prompt 34.
- Published with Aryaman's yes in `runs/night2/` (log, readable log, report). The log's last line holds one absolute home path; it cannot be edited without breaking the hash chain.
- Job A on the 168 accepted tests: 34 confirmed by bash, 12 differ by a known picomatch rule, 0 may lock in a bug, 122 not checkable (72 never ask a match question, 50 ask one bash reads differently). Do not say all 168 are proven right.

What we may say: in the 6-hour run SonarQube rejected no test, so say "nothing merges without it". The rejection is from a drill (`runs/drill/`, README "SonarQube rejects a test"): always say that we planted the bad test.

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
