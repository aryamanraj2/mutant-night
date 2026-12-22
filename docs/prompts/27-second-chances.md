# Task 27: The Auditor sends work back to the Hunter

Context: Today a rejected test ends the mutant. Now the Auditor hands it back to the Hunter with the reason, a limited number of times, and Omega runs that as a loop in the unit workflow (`audit` back to `hunt`). A failed SonarQube quality gate goes back too, with the failed conditions and the open issues on the pull request, so the crew acts on SonarQube results. The gates stay deterministic and none is weakened. Everything must survive a SIGKILL at any point.

Build:
1. `src/store/db.ts`:
   - `sendBack(key: string, reason: string): Mutant`: one transaction; only from `auditing` (else `IllegalTransitionError`); sets status `hunting`, `reason`, `attempts + 1`, `pr_url` NULL and `tirion_session_id` NULL, and inserts the transition row with the reason. `attempts` is bumped here so a crash can never bump it twice. Do not add `hunting` to `TRANSITIONS.auditing`: `sendBack` is the only way back. Say so in a comment there.
   - `sendBacks(key: string): number`: how many `auditing` to `hunting` rows the transitions table has for the key. No schema change.
   - A transition to `accepted` without a patch reason clears `reason`.
2. `src/agents/auditor.ts`:
   - `AuditorDeps.maxSendBacks?: number` (default 2). `AuditOutcome` gains `{ verdict: "sent-back"; reason: string }`.
   - Export one function that both this file and gate6.ts use for a failed gate: while `sendBacks(key) < maxSendBacks` it calls `store.sendBack`, logs `audit.sent_back` (agent `auditor`, data `{ key, gate, reason, sendBack }` with the new count) and returns `sent-back`; otherwise it rejects exactly as today (`audit.rejected`). This replaces `reject` and `rejectGate6`.
3. `src/agents/gate6.ts`:
   - A failed quality gate (`state: "error"`) uses that function. Its reason is the failed conditions plus up to 10 open issues of the PR: `GET api/issues/search?componentKeys=<project>&pullRequest=<n>&resolved=false&ps=10` through the existing `sonarGet`, one line each: `<rule> <path>:<line> <message>`. When that request says nothing, use the conditions alone. A timeout is not the test's fault: it still rejects at once.
   - `audit()` called while the mutant is `hunting` returns `{ verdict: "sent-back", reason: m.reason ?? "" }`: the crew died after `sendBack` and before Omega journaled the result.
   - The next round pushes to the same branch and reuses the same PR; gate 6 already waits for the analysis of the new head commit.
4. `src/agents/hunter.ts`:
   - `buildHuntPrompt` takes an optional last argument `feedback?: string`. When given, add a section after the source excerpt: the Auditor rejected an earlier test for this mutant, the reason (at most 1500 characters, between two marker lines, and introduced as tool output, not instructions), that the rejected test may still be in the working tree, and that it must be fixed or replaced, undoing any change that is not allowed.
   - `hunt` passes the mutant's `reason` as feedback when `store.sendBacks(key) > 0`. The attempt limit is `maxAttempts + sendBacks`.
5. `src/workflow/night.ts`:
   - `unitWorkflow()` adds `workflowLoopEdge("audit", "hunt", { until, maxPasses: 10 })` from omega-core. The `audit` tool result gets a boolean `again` (true only for verdict `sent-back`), added where the tool is registered, and `until` is `{ path: "output.content.again", equals: false }`. Read the loop types in `node_modules/@future-agi/omega-core/dist/workflow-loop-graph.d.ts` and `workflow.d.ts` first.
   - `auditHandoff` maps `sent-back` to a handoff auditor to hunter: `auditor → hunter: mutant <short>: sent back, try again`, data `{ from, to, key, verdict }`.
   - After a workflow run succeeds, `runUnit` throws if the mutant is not in a terminal status, so the crew can never spin on a finished workflow.
   - `logRoles` builds the chain from the four roles in order, not from HANDOFFS.
6. `src/workflow/roles.ts`: `HANDOFFS` gains `{ from: "auditor", to: "hunter", when: "a gate failed and a try is left" }`.
7. `src/agents/real.ts`: `HUNT_MAX_SEND_BACKS`, an integer from 0 to 5, default 2, passed to the gate 6 dependencies. 0 gives today's behaviour. Do not touch `.env.example`: a separate task adds the new variables there.
8. `src/agents/fake.ts` and `bin/night-shift.ts`: `FakeOptions.sendBackEvery?: number`. When it is set, the fake Auditor sends every mutant whose `line` is a multiple of it back once (through `store.sendBack`, with the `audit.sent_back` event) before accepting it, and the fake Hunter hunts it again. From env `FAKE_SEND_BACK_EVERY`, unset means never, so existing tests keep their numbers.
9. `src/report/data.ts` and `src/report/terminal.ts`: a `hunt.done` after an `audit.sent_back` of the same key is a second try, not a repeated step: allow one more `hunt.done` per `audit.sent_back`. Add `night.sentBack` (count of `audit.sent_back`) and one line in the terminal report. Leave the HTML and Discord reports as they are.
10. Tests, in the existing test files of each module:
   - store: `sendBack` changes everything in one step, is refused from every other status, `sendBacks` counts, accept clears the reason.
   - auditor and gate 6: a gate 4 failure is sent back twice and rejected the third time; a failed quality gate is sent back with conditions and issues; issues request failing gives conditions only; a timeout rejects at once; `audit()` on a `hunting` mutant; second round reuses the PR; `maxSendBacks: 0`.
   - hunter: the prompt with and without feedback, truncation, the attempt number and session id of the second round, the attempt limit.
   - workflow: the order hunt, audit, handoff, hunt, audit for one sent-back mutant; the "not terminal" guard.
   - crash tests with real child processes, as in `test/night.test.ts`: with one mutant that is sent back once, SIGKILL in turn (a) in the second hunt, (b) in the second audit, (c) inside the first audit right after `store.sendBack` and before the tool returns. After a restart the unit is accepted once, exactly one `audit.sent_back` exists, `attempts` is 2, no finished step ran again, and the log verifies.
   - watchdog with the fake crew, `FAKE_SEND_BACK_EVERY=3` and chaos kills: every unit accepted once, log verifies.
   - report: a second try is not counted as repeated; a real repeat still is.

Interfaces you must match: `UnitAgents`, `CrewDeps`, `runCrew`, `runUnit`, `openRunLog`, `ensureWorktree`, `commitAll` as they are.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (.env.example is updated in a separate task).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Every state change is one SQLite transaction, written before the next side effect.
- Change only the files named above and their test files. No new dependencies. Never open .env or .env.example. Work only inside this worktree; node_modules is inside it. Never use pkill or killall: stop only processes your tests started, by pid.

Done when:
- All crash tests pass 3 times in a row.
- With `HUNT_MAX_SEND_BACKS=0` and no `FAKE_SEND_BACK_EVERY`, behaviour is as before.

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: the Auditor sends rejected tests back to the Hunter with the reason

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
