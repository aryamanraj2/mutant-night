# Task 18: The crew's roles become named Omega agents with explicit tools and logged handoffs

Context: Omega is the workflow backbone today (`src/workflow/night.ts`: `defineWorkflow`, `AgentWorkflowRunner`, atomic checkpoints, the durable tool journal), and the Hunter runs Tirion under Omega's `SubagentSupervisor` (task 14). But the agents themselves are plain functions behind two anonymous tool steps. The Omega judges score "clear agent roles with handoffs" (Idea.md section 3), and Idea.md section 5 ("The agents") names five roles: Saboteur, Hunter, Auditor, Reporter, plus Insomnia in the watchdog.

This task declares the four crew roles as Omega agents (`agent()` from `@future-agi/omega-core`) with an explicit `tools` list each, ties every workflow step to its role, and logs each handoff in the run log. It must not add a model call anywhere: the Hunter's work is Tirion's, and the Auditor stays a deterministic gate (a model's REJECTED text is only advisory in Omega, see CLAUDE.md section 8). Crash safety must not change.

Work in the worktree you were opened in (`~/mn-roles18`), on branch `feat/omega-roles`. Do not switch branches. Run `npm ci` once before anything else.

Read first: `src/workflow/night.ts`, `bin/night-shift.ts`, `test/night.test.ts`, and in `node_modules/@future-agi/omega-core/dist/framework.d.ts`: `agent`, `DefineAgentOptions` (`id`, `name`, `description`, `instructions`, `tools`, `model`), `OmegaAgent`, `toolStep`, `OmegaToolWorkflowStepOptions` and `OmegaWorkflowStepOptions` (`label`, `description`).

## Build

### 1. `src/workflow/roles.ts` (new)
```ts
export type RoleId = "saboteur" | "hunter" | "auditor" | "reporter";
export const ROLE_TOOLS: Readonly<Record<RoleId, readonly string[]>>;   // saboteur: ["sabotage"], hunter: ["hunt"], auditor: ["audit"], reporter: ["report"]
export const ROLES: Readonly<Record<RoleId, OmegaAgent>>;               // built with agent({ id, name, description, instructions, tools })
export const HANDOFFS: ReadonlyArray<{ from: RoleId; to: RoleId; when: string }>;
// saboteur -> hunter ("a mutant survived Stryker"), hunter -> auditor ("Tirion wrote a test"), auditor -> reporter ("the gates gave a verdict")
export function roleOfTool(toolName: string): RoleId;                    // throws on an unknown tool
```
- No `model` on any role. Each `instructions` is 2 to 4 sentences saying what the role does and what it must never do (from Idea.md section 5: the Hunter only adds tests through Tirion; the Auditor never trusts a model's verdict and rejects production-code changes, cheating patterns, and anything SonarQube does not pass; the Saboteur only runs Stryker; the Reporter only reads the store and the log). `description` is one line.
- If `agent()` refuses a spec without a model, or `tools` cannot name a tool that is not registered yet, stop and say so in the report instead of working around it.

### 2. `src/workflow/night.ts`
- Register the `hunt` and `audit` tools with a `description` that names the owning role (`Hunter: ...`, `Auditor: ...`), and check at registration that `roleOfTool(name)` agrees with `ROLE_TOOLS` (a test covers it).
- Give each tool step a `label` and `description` from its role (`label: "Hunter"`, `description: ROLES.hunter.description` or similar, whatever the types allow). Keep the step ids `hunt` and `audit` and the tool names unchanged, so existing checkpoints and journals still match.
- Handoffs in the log, written by the tool wrapper right after the agent returns:
  - after `hunt` returns `{ kind: "auditing" }` (the real Hunter) or the fake equivalent: `log.append(<from role>, "handoff", "hunter → auditor: mutant <short>: test ready for the gates", { from: "hunter", to: "auditor", key })`.
  - after `audit` returns a verdict (accepted or rejected): `auditor → reporter: mutant <short>: <verdict>`, data `{ from, to, key, verdict }`.
  - A `stuck` hunt hands off to the reporter: `hunter → reporter: mutant <short>: stuck, needs you`.
  - Read the shapes the real and fake agents return (`src/agents/hunter.ts` `HuntOutcome`, `src/agents/gate6.ts` `FinalOutcome`, `src/agents/fake.ts`) and map them in one small exported function `handoffFor(tool: string, key: string, result: unknown): { from: RoleId; to: RoleId; message: string; data: Record<string, unknown> } | undefined`. Unknown shapes return undefined (no handoff line, no throw).
  - The handoff line is written after the agent's own events and before the tool result is journaled, the same window `hunt.done` already has. A SIGKILL in that window can repeat one handoff line on resume; that is the known gap in docs/STATUS.md, do not try to close it here.
- `runCrew`: log the crew line once per process start as today, and add one line listing the roles, right after `crew.started` or `crew.resumed`: agent `system`, type `crew.roles`, message `roles: saboteur (sabotage) → hunter (hunt) → auditor (audit) → reporter (report)`, data `{ roles: [{ id, tools }] }`.
- Keep `toolJournalSource(runner) === "explicit"`; no `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`.

### 3. `bin/night-shift.ts`
After the real Saboteur's `scan.done`, when it found survivors, log the first handoff: agent `saboteur`, type `handoff`, `saboteur → hunter: <n> surviving mutants queued`, data `{ from: "saboteur", to: "hunter", survived: n }`. Do the same after `seedFakeMutants` for the fake crew. Nothing else in the file changes.

### 4. Tests
- `test/roles.test.ts` (new): every role has a name, description, instructions and exactly its `ROLE_TOOLS`; no role has a model; `HANDOFFS` chains saboteur → hunter → auditor → reporter; `roleOfTool` maps all four tools and throws on an unknown one.
- `test/night.test.ts`: keep every test. Add: a fake crew of 3 units logs `crew.roles` once and, per unit, exactly one `hunter → auditor` and one `auditor → reporter` handoff in that order after that unit's `hunt.done`; `handoffFor` covers the real Hunter's `auditing` and `stuck` outcomes, gate 6's `accepted` and `rejected`, and an unknown shape; a SIGKILL test that already exists still passes, and `verifyFile` is OK.
- `test/night-shift.test.ts`: the fake crew logs the `saboteur → hunter` handoff once with the seeded count.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs and the cookbook show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync; this task adds no new variable).
- No model call anywhere in the crew. No `runAgent`, no provider, no API key.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used.
- Kill-timing tests wait on the store or the log file (poll every 100 ms), not on sleeps alone.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/workflow/roles.ts`, `src/workflow/night.ts`, `bin/night-shift.ts`, `test/roles.test.ts`, `test/night.test.ts`, `test/night-shift.test.ts`. Do not change the agents, the store, the run log, the watchdog or anything under `src/report/`. If one needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `roles.ts` at 100% and `night.ts` at 90% lines or more.
- `npm test` logs no `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`.
- `test/night.test.ts` passes 3 times in a row.
- A fake crew's `night-shift.log` reads as a story: roles, then per unit hunt, handoff, audit, handoff.

## Verify (run each from `~/mn-roles18` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-18-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-18-test.log; grep -c JOURNAL_ABSENT /tmp/mn-18-test.log
- npm run coverage > /tmp/mn-18-cov.log 2>&1; echo "exit=$?"; grep -E "All files|roles|night" /tmp/mn-18-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/night.test.ts > /tmp/mn-18-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-18-$i.log; done
- R=$(mktemp -d); NIGHT_RUNS_DIR=$R node bin/night-shift.ts --seed-fake 2; cat $R/night-shift.log

Commit message (the orchestrator uses it; do not commit yourself): feat: crew roles are named omega agents with logged handoffs

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about, especially whether `agent()` accepted model-less specs and what `label`/`description` the step options took.
