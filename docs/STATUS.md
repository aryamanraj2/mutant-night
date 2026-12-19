# Status tracker

Owned by the orchestrator (Claude Code). Updated after every verified Tirion report.

Last update: Sat Dec 19, 2026, ~15:45 IST

## Saturday Dec 19: skeleton

- [ ] 01 Scaffold: package.json, tsconfig, node:test + c8, `src/version.ts` + test (prompt: `prompts/01-scaffold.md`, sent)
- [ ] 02 CI + SonarQube Cloud scan green, quality gate computed
- [ ] 03 SQLite store `src/store/db.ts`: schema, lifecycle transitions, stable mutant key
- [ ] 04 Run log `src/log/runlog.ts` + `bin/verify-log.ts`: human log + hash-chained JSONL, tamper test
- [ ] 05 Omega workflow `src/workflow/night.ts` + fake agents + `bin/night-shift.ts`: atomic checkpoints, durable tool journal
- [ ] 06 Watchdog `bin/watchdog.ts` + crash-and-resume integration test (20 units, 2 SIGKILLs)

## Sunday Dec 20: real agents

- [ ] Saboteur: Stryker on the picomatch fork, survivors stored
- [ ] Hunter: Tirion headless wrapper, worktrees, session ids
- [ ] Auditor: deterministic gates + SonarQube PR gate
- [ ] One mutant end to end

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

- No CI runs yet. SonarQube gate not computed until prompt 02 lands.
- TypeScript pinned to 6.0.x in prompt 01 (7.x is the new native compiler; not worth the risk today).
