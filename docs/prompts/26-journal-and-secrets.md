# Task 26: One journal per mutant, and no secrets for child programs

Context: Two repairs before the crew gets a retry loop.
(a) `src/workflow/night.ts` opens Omega's durable tool journal under the run id `<key>:<attempts>`. The Hunter bumps `attempts` during its first hunt, so after a crash the restarted crew looks under another id and never finds the journal of the interrupted run. The store and the checkpoint still prevent repeated work, but the journal does nothing. When the id does match, the resume fails with "its external effect is indeterminate", and `runUnit` matches that text and retries under a time-stamped id.
(b) Programs the crew starts get its whole environment, so Tirion, Stryker and the target's test suite (which runs tests a model just wrote) can read `SONAR_TOKEN` and `DISCORD_WEBHOOK_URL`. They need neither.

Build:
1. `src/workflow/night.ts`:
   - The journal run id is the mutant key alone, the same for every restart.
   - Register the `hunt` and `audit` tools with `annotations: { idempotent: true }`. Both check the store's status first, so running an interrupted one again is safe. State that in a short comment at the registration.
   - Delete `INDETERMINATE`, the text matching, the `runIdSuffix` parameter and the `unit.indeterminate` event. Merge `runUnit` and `runAttempt` into one function if nothing else is left; keep the exported name `runUnit` and its signature.
   - Keep the `toolJournalSource(runner) !== "explicit"` check.
2. `src/agents/child-env.ts`: `export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv` returns a copy without `SONAR_TOKEN`, `DISCORD_WEBHOOK_URL`, `FI_API_KEY`, `FI_SECRET_KEY`, `GITHUB_TOKEN` and `GH_TOKEN`. It never changes its input. It is a deny list on purpose: Tirion needs PATH, HOME and its provider's own variables.
3. Pass `env: childEnv()` where the crew starts a program that is not ours:
   - `bin/tirion-worker.ts`: the `spawn` of Tirion.
   - `src/agents/auditor.ts`: the `spawn` in `runCommand`.
   - `src/agents/saboteur.ts`: the Stryker `execFileAsync` call (not the `git rev-parse` one).
   Leave `gh` (gate6.ts), git, the watchdog, the crew and the report as they are.
4. `README.md`, "AI tools used", the Omega line only: the code imports `@future-agi/omega-core` 1.4.0; `omega-sdk` and `omega-memory` are installed but not imported. Change nothing else in the README.
5. Tests:
   - `test/night.test.ts`: a real crash test. A child process runs `runCrew` with agents that behave like the real Hunter (transition survived to hunting, then `bumpAttempts`, then SIGKILL itself during the first hunt). A second process on the same runs dir finishes the unit. Assert: each unit is accepted once, the journal database holds entries for that mutant under one run id only (its key), and no `unit.indeterminate` event exists. Do the same with a SIGKILL during `audit`, and assert that the finished hunt did not run again. Update or remove tests that covered the deleted text matching.
   - `test/child-env.test.ts`: each denied name is removed, others stay, the input object is unchanged.
   - For each of the three call sites, one test in its existing test file: set `SONAR_TOKEN` to a dummy value in the parent, start a small program that prints whether it sees it, and assert that it does not, and that PATH is still there. Restore `process.env` afterwards. Never print a real environment value.

Interfaces you must match: `UnitAgents`, `CrewDeps`, `runCrew`, `runUnit`, `checkpointSaver` as they are. Check the annotation and journal types in `node_modules/@future-agi/omega-core/dist/*.d.ts` instead of guessing.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync; this task adds no variable).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Change only the files named above. No new dependencies. Never open .env or .env.example. Work only inside this worktree. Never use pkill or killall: stop only processes your tests started, by pid.

Done when:
- The two crash tests pass 5 times in a row, and the hunt crash test fails when only the old run id is put back (say how you checked; undo that change afterwards).

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: one Omega journal per mutant, and no secrets in the environment of child programs

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
