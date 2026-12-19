# Status tracker

Owned by the orchestrator (Claude Code). Updated after every verified Tirion report.

Last update: Sat Dec 19, 2026, ~19:00 IST

## Saturday Dec 19: skeleton

- [x] 01 Scaffold: package.json, tsconfig, node:test + c8, `src/version.ts` + test (`d74b3f5`, verified: typecheck, 2/2 tests, 100% coverage, 0 prod vulns)
- [x] 02 CI + SonarQube Cloud scan green, quality gate computed (PR #1: CI green, gate OK, 0 issues, 0 hotspots, coverage imported 100%)
- [x] 03 SQLite store `src/store/db.ts`: schema, lifecycle transitions, stable mutant key (`0ed4a77`, 12 tests, 100% coverage; PR #2 merged: CI green, gate OK, new-code coverage 100%, 0 issues)
- [x] 04 Run log `src/log/runlog.ts` + `bin/verify-log.ts`: human log + hash-chained JSONL, tamper test (`876a6ed` + Sonar fix `f20cb6d`, 35 tests, 100% coverage; PR #3 merged: CI green, gate OK, 0 issues)
- [x] 05 Omega workflow `src/workflow/night.ts` + fake agents + `bin/night-shift.ts`: atomic checkpoints, durable tool journal (`d3d22a4`, 47 tests, crash test 3/3, no JOURNAL_ABSENT warning, indeterminate step reconciled; PR #4 merged: CI green, gate OK, new-code coverage 96.4%, 0 issues)
- [x] 06 Watchdog `bin/watchdog.ts` + crash-and-resume integration test (20 units, 2 SIGKILLs) (`f5ce410`, 52 tests, watchdog test 3/3, coverage 98.3%; PR #5 merged: CI green, gate OK, new-code coverage 96.8%, 0 issues)

## Sunday Dec 20: real agents

Pulled forward to Saturday evening. Prompts run in parallel waves, each in its own git worktree and Tirion session.

- [x] 07 Saboteur `src/agents/saboteur.ts` + `bin/saboteur.ts`: Stryker JSON report into the store, end positions, report cache (`feat/saboteur` + 07b key fix; real fork run: 514 stored, 136 survived, 378 killed; PR #6: CI green, gate OK, coverage 98.4%, 0 issues. Approved, merge by Aryaman)
- [x] 08 Git worktrees `src/git/worktree.ts`: per-mutant branch, idempotent create/reset/diff/commit (PR #7 merged: CI green, gate OK, coverage 95.6%, 0 issues, 0 hotspots)
- [ ] 09 Hunter: Tirion headless call, retries/backoff, deterministic session id (`--session-id` + `--resume-existing`), stuck after 3 (`prompts/09-hunter.md`, wave 2)
- [ ] 10 Auditor gates 1 to 5: test-only diff, cheat patterns, suite passes, mutant applied fails, marker file for crash during gate 4 (`prompts/10-auditor-gates.md`, wave 2)
- [ ] 11 Auditor gate 6: PR on the fork + SonarQube gate (wave 3)
- [ ] 12 Wire real agents into the workflow, one picomatch mutant end to end (wave 3)
- [x] Hand step: fork `aryamanraj2/picomatch` (default branch `master`), cloned to `~/nightshift-targets/picomatch`, Stryker 8 + config at `b99e160`. Stryker run: 514 mutants, 136 survived, 2m36s.

## Monday Dec 21: night prep

- [ ] Reporter (HTML, Discord, terminal)
- [ ] Chaos agent (Insomnia)
- [ ] 1-hour daytime test run
- [ ] First 6-hour unattended run (Monday night)

## Tuesday Dec 22

- [ ] Fixes from Monday's run
- [ ] Backup 6-hour run if needed
- [ ] Pick tests to upstream

## Wednesday Dec 23

- [ ] Demo video (3 min or less)
- [ ] README polish
- [ ] Submit by evening (deadline 11:59 PM IST)

## Notes

- Next step (Sat evening): after PR #6 merges, run wave 2 in parallel worktrees `~/mn-hunter` (`feat/hunter`, prompt 09) and `~/mn-auditor` (`feat/auditor`, prompt 10), one new Tirion session each. Then write 11 (PR + SonarQube gate on the fork) and 12 (wire real agents, one mutant end to end).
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
