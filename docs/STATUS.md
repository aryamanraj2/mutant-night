# Status tracker

Owned by the orchestrator (Claude Code). Updated after every verified Tirion report.

Last update: Wed Dec 23, 2026, afternoon

## Saturday Dec 19: skeleton

- [x] 01 Scaffold: package.json, tsconfig, node:test + c8, `src/version.ts` + test (`d74b3f5`, verified: typecheck, 2/2 tests, 100% coverage, 0 prod vulns)
- [x] 02 CI + SonarQube Cloud scan green, quality gate computed (PR #1: CI green, gate OK, 0 issues, 0 hotspots, coverage imported 100%)
- [x] 03 SQLite store `src/store/db.ts`: schema, lifecycle transitions, stable mutant key (`0ed4a77`, 12 tests, 100% coverage; PR #2 merged: CI green, gate OK, new-code coverage 100%, 0 issues)
- [x] 04 Run log `src/log/runlog.ts` + `bin/verify-log.ts`: human log + hash-chained JSONL, tamper test (`876a6ed` + Sonar fix `f20cb6d`, 35 tests, 100% coverage; PR #3 merged: CI green, gate OK, 0 issues)
- [x] 05 Omega workflow `src/workflow/night.ts` + fake agents + `bin/night-shift.ts`: atomic checkpoints, durable tool journal (`d3d22a4`, 47 tests, crash test 3/3, no JOURNAL_ABSENT warning, indeterminate step reconciled; PR #4 merged: CI green, gate OK, new-code coverage 96.4%, 0 issues)
- [x] 06 Watchdog `bin/watchdog.ts` + crash-and-resume integration test (20 units, 2 SIGKILLs) (`f5ce410`, 52 tests, watchdog test 3/3, coverage 98.3%; PR #5 merged: CI green, gate OK, new-code coverage 96.8%, 0 issues)

## Sunday Dec 20: real agents

Pulled forward to Saturday evening. Prompts run in parallel waves, each in its own git worktree and Tirion session.

- [x] 07 Saboteur `src/agents/saboteur.ts` + `bin/saboteur.ts`: Stryker JSON report into the store, end positions, report cache (`feat/saboteur` + 07b key fix; real fork run: 514 stored, 136 survived, 378 killed; PR #6 merged: CI green, gate OK, coverage 98.4%, 0 issues)
- [x] 08 Git worktrees `src/git/worktree.ts`: per-mutant branch, idempotent create/reset/diff/commit (PR #7 merged: CI green, gate OK, coverage 95.6%, 0 issues, 0 hotspots)
- [x] 09 Hunter: Tirion headless call, retries/backoff, deterministic session id, stuck after 3 (`8a0f3cc`, 09 + 09b fix for explicit model and provider error classes; 102 tests, hunter.ts 100%; real picomatch mutant reached auditing in 19 s; PR #8 merged: CI green, gate OK, 0 issues, 0 hotspots)
- [x] 10 Auditor gates 1 to 5 (`12d89e0`, 10 + 10b fix: spawn with a real process-group kill, `node --test` suite; 77 tests, auditor.ts 98.8%; both real Hunter tests passed gates 1-5 on picomatch, gate 4 checked by hand; PR #9 merged: CI green, gate OK, 0 issues, 0 hotspots)
- [x] 11 Auditor gate 6: PR on the fork + SonarQube gate (`b8dbc42`; real fork: mutant 30de62a2 accepted via aryamanraj2/picomatch#1, gate OK, 91 s; PR #10: CI green, gate OK, coverage 94.6%, 0 issues, 0 hotspots; merged)
- [x] 12 Wire real agents into the workflow (merged; real fork: `night-shift --real --max-units 1` ran Saboteur, Tirion (24 s), gates 1-5; SIGKILL right after `auditing` resumed at stage auditing with no second Tirion call, verify-log OK. + 12b git identity fix; PR #11: CI green, gate OK, coverage 99.7%, 0 issues, 0 hotspots)
- [x] 13 Crew runs all six gates (`audit` from gate6), gate 6 env vars, Hunter logs retry reasons, `crew.done` wording. + 13b gate 6 waits for SonarQube's analysis of the pushed commit (a reused PR was accepted on a stale analysis) + 13c store sets `busy_timeout` first (CI `database is locked`). Real fork: `--real --max-units 1` took 30de62a2 to accepted on reused PR #1, waited for the new commit's analysis. PR #12: CI green, gate OK, coverage 98.3%, 0 issues, 0 hotspots; merged
- [x] Hand step: fork `aryamanraj2/picomatch` (default branch `master`), cloned to `~/nightshift-targets/picomatch`, Stryker 8 + config at `b99e160`. Stryker run: 514 mutants, 136 survived, 2m36s.

## Monday Dec 21: night prep (started Sunday)

Wave 4 (parallel, no shared files):
- [x] 14 Hunter runs Tirion under Omega `SubagentSupervisor` (`bin/tirion-worker.ts`, `src/agents/tirion-runner.ts`) + orphaned-Tirion kill via pidfile (`8450fc3`; 135 tests, tirion-runner 97%, hunter 99%; real fork: Tirion via runner wrote a test in 12 s, gates 1-6 passed; crew group SIGKILL mid-hunt + restart killed the old Tirion, logged `hunt.orphan_killed`, one Tirion, verify-log OK, no JOURNAL_ABSENT; opened fork PR picomatch#2 (mutant d9e43218, accepted); PR #13: CI green, gate OK, coverage 95.7%, 0 issues, 0 hotspots; merged)
- [x] 16 Insomnia chaos inside the watchdog (`src/chaos/insomnia.ts`), crew group kill, `NIGHT_HOURS` time limit (`46f499d`) + 16b watchdog stops the crew on SIGINT/SIGTERM (`b8d4e8d`; Ctrl-C used to orphan the detached crew). 145 tests, insomnia 100%, watchdog 95.5%; by hand: chaos kills 1, 2 with 20 units accepted once each, deadline exit 0, Ctrl-C exit 130, no crew left, verify-log OK. PR #14: CI green, gate OK, coverage 95.1%, 0 issues, 0 hotspots; merged

Wave 5 (15 and 18 in parallel, no shared files; 17 after 15 merges):
- [x] 15 Reporter core: report data from store + events, `runs/morning-report.html`, terminal summary, `bin/report.ts`, `Store.all()` (192 tests, src/report 99.6%; real r14 runs dir: headline quotes line 7 of lib/picomatch.js, score 71.0% -> 71.8%, both fork PRs linked, store untouched; PR #15: CI green, gate OK, coverage 99.1%, 0 issues, 0 hotspots; merged)
- [x] 17 Reporter delivery: Reporter agent summary (Omega, `providerDefaults: false`, blocking `spendBudget`), numbers fallback, Discord webhook (URL never printed or logged), `bin/report.ts --discord --log`, watchdog runs the report after `watchdog.done`/`watchdog.deadline` (`1e95f29`; 244 tests, summary/discord/report.ts 100% lines; by hand: r14 copy with a local webhook, no URL leak, verify-log OK; fake night ends `watchdog.done` then `report.written`; SIGINT exit 130, no report. Real Nova call reached Bedrock but hit the daily token quota, so the fallback was used. PR #17: CI green, gate OK, coverage 99.1%, 0 issues, 0 hotspots; merged)
- [x] 18 Named Omega agents per stage (Saboteur, Hunter, Auditor, Reporter) with explicit tools and handoffs in the workflow; Auditor stays a deterministic gate; no model call (165 tests, roles 100%, night 98%; watchdog CHAOS=1 on 20 fake units: 2 kills, 20 accepted, exactly 20 handoffs each way, verify-log OK; PR #16: CI green, gate OK, coverage 100%, 0 issues, 0 hotspots; merged)
- [x] 19 Log anchor: watchdog pushes the run log head hash to `runs/<date>-<runs dir>` every `ANCHOR_MINUTES` (off by default), checkout untouched (git plumbing), no force push; `.env.example` region fix. + 19b `crew.resumed` when a restart finds every unit finished (fixed a 1-in-6 chaos test flake, also on main) + 19c/19d git by absolute path (SonarCloud S4036). 266 tests, anchor.ts 99.6%; by hand: fake night pushed 2 anchors to a real runs branch, last matched verify-log (48 events incl. report.written), test branch deleted. PR #18: CI green, gate OK, 0 issues, 0 hotspots
- [x] 1-hour daytime test run, Hunter on ChatGPT `gpt-6-luna` (`~/nightshift-runs/day1h`): 33 accepted (fork PRs #2 to #34, each once), 5 rejected at gate 4, 1 stuck (argued equivalent), 4 Insomnia kills each resumed in about 4 s at its stage, deadline then `report.written`, verify-log OK (335 events), no leftover crew or Tirion. Gate 6 wait 41 to 84 s. About 33 mutants an hour, so the night targets `lib/parse.js` (505 survivors)
- [ ] First 6-hour unattended run (Monday night; docs/RUN-CHECKLIST.md, section C)

## Tuesday Dec 22

- [x] 20 README for submission (PR #19 merged). Still to fix: it names `omega-sdk` and `omega-memory`, but the code only imports `omega-core`; results table is TBD
- [x] 21 Hunter proves its test against the mutant, queue ordered by key (Tirion on Sonnet 5.6; 272 tests, PR #20 merged: CI green, gate OK, new-code coverage 100%, 0 issues, 0 hotspots)
- [x] 22 Fork scan from GitHub Actions (`sonar.yml` on aryamanraj2/picomatch, fork PR #38: gate OK on the pushed commit 63 s after opening). Replaces Automatic Analysis, degraded on SonarQube Cloud since 08:07 IST and switched off for the fork
- [x] night1 (started 13:17, stopped by hand 14:54, not a valid 6-hour run): 0 accepted, 35 rejected at gate 4, 1 at gate 6 (no analysis in 15 min), 2 stuck, 7 kills all resumed, verify-log OK (292 events)
- [x] 25 Pull the plug on the watchdog (Tirion on Sonnet 5.6): closing the terminal or a SIGKILL of the watchdog used to leave the old crew running, so a restart ran two crews and broke the hash chain. Now SIGHUP stops the crew, the crew dies with its watchdog (IPC), and SQLite locks allow one watchdog and one crew per runs dir (283 tests; by hand on the fake crew: real terminal closed 3/3 and SIGKILL 3/3 resumed, 12 of 12 accepted once, verify-log OK; PR #21 merged: CI green, gate OK, new-code coverage 92.3%, 0 issues, 0 hotspots). Not yet tried with the real crew mid-Tirion
- 23 report page: ours again since Dec 23, 14:15 (the teammate's design is not coming). Gaps and next steps are in HANDOFF.md; the build will be prompt 41. 24 voice note: still paused. Partial, unverified work is in `~/mn-report` and `~/mn-voice`
- [x] 26 Journal and secrets (Tirion on Sonnet 5.6): the Omega tool journal is keyed by the mutant alone, so a restart finds it; Tirion, Stryker and the target's tests no longer see our tokens; README names the one Omega package we import (289 tests; PR #22 merged: CI green, gate OK, new-code coverage 96.7%, 0 issues, 0 hotspots). Not yet tried with the real crew
- [x] 27 Second chances (Tirion on Sonnet 5.6): a failed gate sends the test back to the Hunter with the reason, at most 2 times, as an Omega loop edge; a failed SonarQube gate sends its conditions and issues (304 tests; by hand on the fake crew with send-backs: terminal closed 2/2 and SIGKILL 2/2, 12 of 12 accepted once, verify-log OK; PR #23). Not yet tried with the real crew
- [x] 28 Auto-merge (Tirion on Sonnet 5.6): with `AUTO_MERGE=1` the fork's PR is squash-merged into master after SonarQube passed that exact commit; each test goes in its own new file, checked by gate 1; merged or closed PRs are not reused (308 tests, crash test 3/3; PR #24 merged: CI green, gate OK, new-code coverage 99.3%, 0 issues, 0 hotspots). Not yet tried with a real merge
- [x] 29 Coach (Tirion on Sonnet 5.6): with `COACH=1` an Omega agent turns each rejection into short advice for the next hunt; its model is Tirion on the Hunter's profile; advice only, raw reason if it fails. 29b gave it the source around the mutant, 29c fixed relative runs dirs, which had broken the Hunter too (337 tests, PR #25 merged: CI green, gate OK, 0 issues, 0 hotspots; live brief on a real mutant)
- [x] 30 Memory for the Coach (Tirion on Sonnet 5.6): one lesson per finished, sent-back mutant in Omega's `SqliteMemoryStore` (`lessons.db`), the 3 closest go into the Coach's input; a memory failure costs nothing else (350 tests, crash tests 3/3, 19 chaos kills by hand; PR #26 merged: CI green, gate OK, new-code coverage 99.2%, 0 issues, 0 hotspots; live brief on two real mutants)
- [x] 31 Settings example and README match the code (Tirion on Sonnet 5.6; PR #27 merged: CI green, gate OK, 0 issues)
- [x] 32 Wait out a used-up plan limit, local times in the report (Tirion on Sonnet 5.6; PR #28 merged: 354 tests, CI green, gate OK, new coverage 100%, 0 issues; not tried against a real used-up limit)
- [x] Short real test (Dec 22, 18:58 to 19:41, `~/nightshift-runs/short1`, `lib/picomatch.js`, Sonnet 5.6): 26 accepted, all 26 squash-merged into the fork, 0 rejected, 0 stuck, none twice; mutation score 71.0% to 81.9%. Closed by SIGHUP twice (once while waiting for SonarQube, once with Tirion mid-task) and killed 3 times by Insomnia: every restart resumed, 1 orphaned Tirion killed. 1 send-back: the Coach advised, the next try was accepted. No lesson was saved: that happens at the next rejection, and there was none. verify-log OK (257 events), anchor head matches, no leftover processes, the fork's merged master passes all 2024 tests. The summary used the numbers fallback (Bedrock still throttled). Demo PR picomatch#1 was merged by this run. The 80 earlier mutant branches are kept in the clone under `refs/backup/before-short1/`
- [x] night2 (Dec 23, 00:00 to 06:00, `~/nightshift-runs/night2`, `lib/parse.js`, Sonnet 5.6): 168 accepted, all merged into the fork, none twice, 0 rejected, 1 sent back, 22 stuck, 23 kills and 23 resumes, log verified (1628 events). Details in HANDOFF.md
- [x] 33 Three holes around the Auditor (PR #29), 34 and 34b lost log lines and prompt rules (PR #30), 35 leftover commands of an orphaned Tirion (PR #31). All by Tirion on Sonnet 5.6; CI green, gate OK, 0 issues; 368 tests on main
- [ ] Backup 6-hour run if needed
- [ ] Pick tests to upstream

## Wednesday Dec 23

Builds run on Sonnet 5.6 with `--reasoning-effort high` from here on (Aryaman's call).

- [x] 36 Crash at every save (`npm run crash-sweep`, its own CI step): 211 saves in the practice crew with 4 mutants, SIGKILL after each, 211 of 211 restarts end in the same state. With `repairLog` switched off in a copy it fails at exactly the 6 saves that need it. Practice crew only. PR #32 merged: CI green, gate OK, 0 issues, 0 hotspots. The step adds about 6 minutes to CI
- [x] 37 Readable log line lost by a kill between the two log writes (found by 36 in 36 of 211 crashes; `events.jsonl` was never affected). Now completed when the log is opened; the sweep requires equal line counts (377 tests, sweep 211 of 211; PR #34 merged: CI green, gate OK, new coverage 98.6%, 0 issues, 0 hotspots)
- [x] 38 README results, `runs/night2/` published (Aryaman's yes; the last event holds one path with the Mac username). PR #33 merged: CI green, gate OK, 0 issues
- [x] 39 Job A, cross-examine the accepted tests with bash 5 (39b escaped patterns, 39c no program or path from arguments after SonarQube failed the gate with 5 security issues, 40 README): 398 tests. night2's 168 accepted tests: 34 confirmed, 12 differ by a known rule, 0 may lock in a bug, 122 not checkable. All 176 answers match the orchestrator's separate script; a bug planted in a copy, with a test that locks it in, is flagged. PR #35 merged: CI green, gate OK, security rating A, new coverage 98.5%, 0 issues, 0 hotspots
- [x] Morning report, the page (Claude Code built this and the two apps, not Tirion: Aryaman's decision, Dec 23). `night.json`, 505 lights, replay, filters, what went wrong first. PR #36 merged
- [x] Morning report, the Mac notch and the iPhone (`apps/`), live feed, `bin/serve.ts` (450 tests; PR #37 merged: CI green, gate OK, new coverage 96.5%, 0 issues, 0 hotspots; the Swift code is not scanned)
- [x] Drafts: `docs/DEMO.md` for night2, `docs/SUBMISSION.md` with the feedback form and both posts
- [x] 1-hour run on `lib/scan.js`: started 16:30, stopped by the orchestrator 16:42 and not restarted (night2 is enough). GitHub has started no scan on the picomatch fork since 00:16 UTC on Dec 23, so gate 6 could not finish: PR 217 at the end of night2 and PR 218 here. Cause unknown; Actions is on and `sonar.yml` is active. 1 test waits in the audit, nothing was accepted or rejected
- [x] SonarQube drill, Dec 23, 18:40 to 18:41 (`runs/drill/`, fork PR 218, not merged): a planted test passed gates 1 to 5, SonarQube failed it (`javascript:S8785`, reliability), the Coach advised, Tirion's next test passed. Third try: the first planted mistake was one SonarQube has no rule for without Chai, the second was stopped by gate 2. Scans ran from this Mac with Sonar's scanner
- [x] Video clips recorded, in `~/Movies/mutant-night/` (`CLIPS.md` there lists what each one shows and when)
- [x] Gate 4 put replacements into the code without their brackets for 2 of the 168 tests. Tirion fixed it (prompt 42), PR #38 merged. Both tests also catch the real bug
- [x] README for judges, and the full recount: 355 of 505, 92.6%. PR #39 merged
- [x] Project page, live on GitHub Pages: built by Tirion (prompt 41), redesigned by Claude Code. PR #40 merged. `docs/VIDEO.md` holds the shared design language
- [x] Project page: the judges' guide comes first, with notes written on the page. PR #42 merged, and the drawing fix in PR #43
- [x] The four clips of the page filmed again on the new page, on the same seconds as before. Voice recorded (Aryaman)
- [ ] Demo video (3 min or less)
- [ ] Submit by evening (deadline 11:59 PM IST)

## Notes

- Hunter trial, Dec 22, same 6 `parse.js` mutants, gates 1 to 5 passed: Sonnet 5.6 5/6 with the old prompt and 6/6 with the prompt from 21; `gpt-6-luna` 2/6 with either. The model is the main cause of night1's gate 4 rejections. Sonnet's one miss was a permission request under fail-on-ask, not a bad test.

- Hunter does not log why an attempt was retried (real run wire1: attempt 1 retried with no reason in the log). Add the reason to `hunt.attempt`/a `hunt.retry_attempt` event in 13 or with the pidfile fix.
- `crew.done` says "queue empty" even when `--max-units` stopped the loop. Cosmetic, fix in 13.
- Fork PR aryamanraj2/picomatch#1 (mutant 30de62a2) is real output of the 11 check; leave it open as a demo PR.
- Wave 3 (Sun): 11 and 12 run in parallel (no shared files). 11 adds `src/agents/gate6.ts` + `store.setPrUrl`; 12 wires agents via a `UnitAgents` interface and stops the reconcile path from bumping Hunter attempts. 12b joins them.
- Gate 6 reads the PR gate from the SonarCloud web API (`api/qualitygates/project_status?pullRequest=`), same data as the MCP tool. SonarCloud project `aryamanraj2_picomatch` uses Automatic Analysis (1 analysis at `b99e160`, 0 PRs so far).
- Known gap (task 14 fixes it): a SIGKILL of the crew orphans a running Tirion (execFile child keeps editing the worktree) while the restarted crew resumes the same session. Needs a Tirion pidfile + kill-on-start in the Hunter.
- The fork's own CI (`test.yml`) runs a 22-job matrix on every PR. Overnight PRs will queue a lot of Actions runs; consider disabling it on the fork before Monday night.
- Headless Tirion must get `--build-provider-profile claude-plan --build-base-model <model>` (HunterDeps `providerProfile`/`baseModel`): the saved default resolves to a broken `gpt-6-luna` profile. Task 12 wires both from env.
- Tirion result `session_id` is its internal `sess_...` id, not our `--session-id` alias; both resume. Hunter stores the internal one.
- Auditor gate 3 reason keeps only the last 15 output lines, which drops the failing test name from node/mocha output. Revisit when task 12 feeds rejections back to Tirion.
- Parallel worktrees: open each Tirion session from its worktree (`cd ~/mn-x && tirion`); a session opened in ~/mutant-night wrote 09 files onto main.
- Mutant key = sha256 of the 7 fields plus endLine/endColumn when present (25 of 514 picomatch mutants collide without the end position).

- Tirion runs on Claude now (Gemini key exhausted Dec 19). Still: one fresh Tirion session per prompt; the orchestrator says when to start a new one.
- From prompt 02 on, Tirion leaves changes uncommitted; the orchestrator verifies and commits (Aryaman's call, Dec 19). Tirion committed and pushed 01 itself.
- Vortex: `tirion vortex setup --cloud eu --organization aryamanraj2 --project aryamanraj2_mutant-night` fails with "Vortex is not enabled for the organization". The token is valid. The hackathon page only requires SonarQube Cloud + a passing gate, not Vortex. Until an org admin can enable it, the SonarQube loop runs through CI: PR scan, then the orchestrator turns gate issues into Tirion fix prompts.
- `bin` added to `sonar.sources` in task 04.
- Omega 1.4 tool journal: a SIGKILL mid-tool-call makes the resume fail closed (indeterminate step). Our reconcile: tools are idempotent via SQLite status, so bump attempts and resume the same checkpoint under a new journal runId (task 05).
- Later (Mon, with git helpers): push the log head hash to a `runs/<date>` branch every 15 min (Idea.md section 5, Logs). Not in task 04.
- Known gap (task 05): a SIGKILL inside the hunt step, after `hunt.done` is logged but before the journal marks the step done, logs a second `hunt.done` on retry. Harmless with fakes; the real Hunter must be idempotent via the stored Tirion session id (Sunday).
- 4 moderate npm audit findings are dev-only (c8 deps); production deps have 0.
- TypeScript pinned to 6.0.x in prompt 01 (7.x is the new native compiler; not worth the risk today).
- Omega so far is the workflow backbone only (defineWorkflow, AgentWorkflowRunner, checkpoints, durable tool journal). Agents are plain functions as tool steps; 14, 17, 18 move Tirion, the Reporter's summary and the stage roles onto Omega.
- Omega's `sweepStaleSessions` only marks dead sessions failed; it does not kill the child, hence the pidfile in 14.
- Each real run on mutant 30de62a2 force-pushes a new test to demo PR picomatch#1 (now 00a06a0, gate OK). Fresh runs dirs start from the same first survivor.
- Tirion's process tree: worker, Tirion and Tirion's claude child each lead their own process group, so a crew group kill leaves Tirion alive until the next hunt's `killOrphan`. A Tirion whose worker died can also exit on its own when its stdout pipe breaks (seen once in the 14 real check).
- `killOrphan` trusts the pidfile: if the pid was reused by a non-group-leader, `process.kill(-pid)` throws ESRCH and the hunt throws. Rare; revisit if it shows up overnight.
- Task 16 detaches the crew, so Ctrl-C/SIGTERM to the watchdog orphaned the crew (checked by hand). 16b makes the watchdog stop the crew on those signals.
- Reporter summary model: Amazon Nova 2 Lite on AWS Bedrock via Omega's built-in Bedrock provider (`OMEGA_MODEL=bedrock:us.amazon.nova-2-lite-v1:0`, `AWS_PROFILE=nightshift`, `AWS_REGION=us-east-2`). Checked Dec 20: us-east-2 answers; us-east-1, us-west-2 and ap-south-1 throw ThrottlingException "Too many tokens per day" on the first call (account daily token quota, not adjustable). Keep the region at us-east-2. No Claude access on Bedrock (Aryaman, Dec 20), so the overnight Hunter keeps Tirion on the `claude-plan` subscription: plan rate limits become Hunter backoff (cap 15 min), which slows the night but does not stop it. Empty means a deterministic fallback summary, so the run does not depend on it.
- Known gap: Auditor suites run in their own process group, so a crew kill mid-suite leaves the suite running until its timeout; the restarted audit may run a second suite in the same worktree.
- Dec 21: every Bedrock route for Nova 2 Lite (`us.` and `global.` profiles, from us-east-2, via Omega and the AWS CLI) throws "Too many tokens per day". The `us.` profile also routes to us-east-1 and us-west-2, so `AWS_REGION=us-east-2` does not pin it. The report falls back to the numbers summary; probe before each run (RUN-CHECKLIST A5).
- `.env.example` still says `AWS_REGION=us-east-1`; fix it in the next small Tirion prompt.
- Run files live in `~/nightshift-runs/` (`env.sh`, `cache/` with the picomatch Stryker report), not in a scratchpad.
- Dec 21: the Hunter moved to Tirion's `chatgpt` profile with `gpt-6-luna` (ChatGPT Go plan) in `~/nightshift-runs/env.sh`, so runs no longer use the Claude plan that this session and the build sessions share.
- Fork CI (`test.yml` on aryamanraj2/picomatch) disabled Dec 21 for the runs; re-enable after Wednesday with `gh workflow enable test.yml --repo aryamanraj2/picomatch`.
- 1-hour test: PR #34 on the fork was opened at the deadline and never accepted; a later run on that mutant reuses it.
