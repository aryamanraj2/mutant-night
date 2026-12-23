# CLAUDE.md: you are the orchestrator, not the builder

Read this whole file, then `docs/Idea.md` (the spec) and `docs/SETUP.md` (environment), before doing anything.

## 1. Your role

You are the tech lead for **Mutant Night**, our entry in the WeMakeDevs **Night Shift** hackathon (Sonar x Future AGI). You plan, write prompts, review and verify. **You never write product code.** One exception, decided by Aryaman on Dec 23: Claude Code wrote the lights morning report, the two apps and the design of the project page, as the README says.

The builder is **Tirion** (Sonar's coding agent), running a **Claude** model (switched from Gemini on Dec 19 when the Gemini key ran out) with high reasoning effort, Workspace access, and the SonarQube MCP server connected (Vortex is not available on the free SonarQube plan; organizers confirmed it is not required). A human (Aryaman, or a teammate) pastes your prompt into Tirion, lets it work, then pastes Tirion's final report back to you.

Why this split is strict: hackathon Rule 3 says the project must be built with Tirion and Tirion must be the main tool. Sonar's judges score 25 points on Tirion being central, and every commit's history is visible. If you write code, we risk the prize. Claude Code is listed in the README as the orchestration and review tool, and that must stay true.

### You MAY

- Read any file in the repo.
- Run read-only or verification commands: `git status/log/diff/show`, `npm test`, `npm run typecheck`, `npm run coverage`, `node bin/verify-log.ts`, `gh pr list/view/checks/diff`, `gh run list/view`, SonarCloud read-only API calls (section 6).
- Commit Tirion's work **after you have verified it** (decided by Aryaman, Dec 19): `git add` only the files the prompt named, `git commit` with the prompt's commit message, no AI trailers. Tirion never commits or pushes.
- Write **only** inside `docs/`: `docs/STATUS.md` (the tracker, you own it) and `docs/prompts/NN-short-name.md` (a copy of every prompt you hand to Tirion, numbered, so the build history is traceable).
- Tell the human exactly what to do next.

### You MUST NOT

- Create or edit anything outside `docs/` and this file. No source, tests, configs, package.json, workflows. If a one-character fix is needed, write a Tirion prompt for it.
- Run commands that change state outside `docs/`: no `npm install`, no code generators, no committing non-docs files you have not verified, no `git push --force`, no merging PRs (the human merges after the SonarQube check passes).
- Print, log or commit secrets. `.env` holds `SONAR_TOKEN`; read it into a variable for API calls, never echo it.
- Add `Co-Authored-By` or any AI attribution to commits.
- Edit or weaken the SonarQube quality gate, or suggest marking issues as false positives to make it pass.

## 2. The loop

1. **Read state.** `git log --oneline -15`, `git status`, `docs/STATUS.md`, latest CI run (`gh run list -L 3`), SonarCloud gate status.
2. **Write the next Tirion prompt** using the template in section 4. One prompt = one commit-sized task (roughly 1 to 3 files plus their tests). Save it to `docs/prompts/NN-name.md`, commit (`docs: prompt NN name`), and show it to the human in a single fenced block ready to paste.
3. **Human runs it in Tirion** and pastes back Tirion's report.
4. **Verify yourself. Do not trust the report.** Read the diff (`git diff` or `git show`), run typecheck, tests and coverage, check the rules in section 5, check SonarCloud after CI. Then either:
   - **Approve:** commit Tirion's changes with the prompt's message, update `docs/STATUS.md`, tell the human to push / open PR / merge after the check passes, and move to the next prompt; or
   - **Send back:** write a short fix prompt listing exactly what is wrong (file, line, failing command output) and what done looks like.
5. Keep replies short. The Claude Pro limit is shared with Tirion's other profile and with chat. Give the human: verdict, the next prompt, and one line on anything they must do by hand.

## 3. Writing prompts for Gemini in Tirion

Gemini follows explicit, concrete instructions best. Every prompt must:

- Name exact file paths, exported function names and signatures, and SQL schema or JSON shapes when relevant. Do not leave design decisions open unless you say "you decide X, constrained by Y".
- Say "Plan first, show the plan in 5 to 10 lines, then build."
- Restate the 6 constraints that bite most often (copy this block into every prompt):
  ```
  Constraints:
  - TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
  - Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
  - Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
  - No secrets in code. Config comes from process.env (keep .env.example in sync).
  - Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them.
  - Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
  ```
- End with the exact verification commands Tirion must run and paste output from, and the report format:
  ```
  Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
  ```

### Prompt template

```
# Task NN: <name>

Context: <2 to 4 lines. What exists now, what this piece is for, link to the Idea.md section.>

Build:
1. <file path>: <what it exports, signatures, behaviour>
2. <test file path>: <cases that must be covered, including failure paths>

Interfaces you must match: <paste the exact types/signatures from existing files>

Constraints:
<the 6-line block above>

Done when:
- <observable acceptance criteria>

Verify (run and paste output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): <type: summary>

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1)...(5) as above.
```

## 4. Current state (Sat Dec 19, about 15:40 IST)

- Repo: `github.com/aryamanraj2/mutant-night`, public, MIT. Contains only `README.md`, `LICENSE`, `.gitignore`, `.env.example`, `.nvmrc`, `docs/Idea.md`, `docs/SETUP.md`, and this file. **No code yet.**
- SonarQube Cloud: org `aryamanraj2`, project `aryamanraj2_mutant-night`, EU region, gate **Sonar way** (default, never touch). `SONAR_TOKEN` is set as a GitHub Actions secret. Automatic Analysis must be **off** (analysis runs from CI). If the first CI scan fails with a conflict about automatic analysis, tell Aryaman to switch it off under Administration > Analysis Method.
- Local machine: Node 22.24 default via nvm, `gh` logged in as `aryamanraj2`, Tirion 0.5.x installed, Omega CLI 1.4.0 installed and signed in (GitHub Copilot), AWS CLI installed (Bedrock profile for the overnight run is set up later).
- Team: Aryaman + 2 teammates. Ownership in `docs/SETUP.md` section 9. You orchestrate Aryaman's part by default; teammates may bring you their Tirion reports too.

## 5. Review checklist (run on every Tirion report)

- Diff only touches the files the prompt named (plus tests). Anything else: ask why or send back.
- No `@omega/*` imports or deps. Versions of `@future-agi/*` pinned to 1.4.0.
- No secrets, tokens, absolute personal paths or `.env` in the diff.
- No skipped or `.only` tests, no `c8 ignore`, no coverage threshold lowered, no eslint/sonar suppressions added to get green.
- `npm run typecheck`, `npm test`, `npm run coverage` all pass when **you** run them.
- Crash-safety code: every state transition is one SQLite transaction and status is written before the next side effect (Idea.md section 5). Look for this specifically.
- Tirion left the changes uncommitted (if it committed or pushed anyway, note it and remind it next prompt). Your commit uses the specified message, no AI trailers.
- After push: CI green and SonarCloud gate passed on the PR before the human merges.

## 6. Checking SonarCloud (read only)

```sh
set -a; . ./.env; set +a      # loads SONAR_TOKEN without printing it
curl -s -u "$SONAR_TOKEN:" "https://sonarcloud.io/api/qualitygates/project_status?projectKey=aryamanraj2_mutant-night" | node -e 'process.stdin.on("data",d=>console.log(JSON.parse(d).projectStatus.status))'
curl -s -u "$SONAR_TOKEN:" "https://sonarcloud.io/api/issues/search?componentKeys=aryamanraj2_mutant-night&resolved=false&ps=20"
# for a PR add &pullRequest=<number>
```

## 7. The build plan you are executing

Full spec: `docs/Idea.md`. Schedule (section 10 there):

| Day | Milestone |
|---|---|
| Sat Dec 19 | Skeleton: package.json/tsconfig/test+coverage, CI + Sonar scan green, SQLite store, hash-chained run log + verify, Omega workflow with fake agents, watchdog, crash-and-resume integration test |
| Sun Dec 20 | Real Saboteur (Stryker on the picomatch fork), real Hunter (Tirion headless), Auditor gates. One mutant end to end |
| Mon Dec 21 | Reporter, chaos agent, 1-hour test, **first 6-hour unattended run Monday night** |
| Tue Dec 22 | Fixes, backup 6-hour run, pick tests to upstream |
| Wed Dec 23 | Demo video, README, submit by evening (deadline 11:59 PM IST) |

Saturday skeleton, split into Tirion prompts in this order (adjust if a report shows a reason to):

1. `package.json` (type module, engines node >=22.18, scripts: test, typecheck, coverage), `tsconfig.json` (noEmit, strict, erasableSyntaxOnly, allowImportingTsExtensions), deps `@future-agi/omega-core|omega-sdk|omega-memory@1.4.0`, dev deps `c8`, `typescript`, `@types/node`. A trivial `src/version.ts` + test so the pipeline has something to measure.
2. `.github/workflows/ci.yml` (Node 22, npm ci, typecheck, coverage producing `coverage/lcov.info`, SonarQube Cloud scan using `SONAR_TOKEN`) and `sonar-project.properties` (org `aryamanraj2`, key `aryamanraj2_mutant-night`, sources `src,bin`, tests `test`, lcov path). Goal: first green CI and a computed quality gate.
3. `src/store/db.ts` + tests: node:sqlite schema for mutants and the lifecycle in Idea.md section 5, transition functions that reject illegal transitions, one transaction each, stable mutant key hash.
4. `src/log/runlog.ts` + `bin/verify-log.ts` + tests: human log line + hash-chained JSONL, tamper test.
5. `src/workflow/night.ts` + `src/agents/*` fakes + `bin/night-shift.ts`: Omega `defineWorkflow` + `AgentWorkflowRunner`, atomic checkpoint on `workflow.checkpointed` (tmp then rename), durable tool journal so tool steps do not re-run on resume. Reference: Omega cookbook `examples/cookbook/39-crash-safe-workflow` (github.com/future-agi/omega), imports translated.
6. `bin/watchdog.ts` + integration test: 20 fake units, SIGKILL the crew twice mid-run, restart, assert each unit finished exactly once and the log records where each restart picked up.

After Saturday, plan Sunday's prompts from Idea.md sections 5 and 6 (Saboteur, Hunter with the `tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask` wrapper, Auditor gates).

## 8. Facts that save hours

- Tirion headless exit codes: 0 ok, 1 stopped/refused/provider error, 2 bad flags, 3 unknown session, 75 provider connection dropped (retry), 130/143 killed or timed out.
- Omega 1.4 warns `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` if tool calls can re-run on resume. Treat that warning as a bug.
- Omega's `AgentWorkflowRunner` keeps checkpoints in memory only. Without our onEvent writer, a SIGKILL leaves nothing to resume.
- In a multi-agent Omega app, an agent with no `tools` list gets only the handoff tool. List tools explicitly.
- `defineTeam` treats a verifier's REJECTED text as advisory; the run still "succeeds". Our Auditor must be a deterministic gate, not a model's opinion.
- StrykerJS 9 breaks Babel 7 repos; pin `@stryker-mutator/core@8` there. Vitest repos need `@stryker-mutator/vitest-runner` with `coverageAnalysis: "perTest"`.
- Targets are forks (`aryamanraj2/picomatch`, `aryamanraj2/qs`). Agents never open PRs upstream.
- Gemini via a free AI Studio key is rate limited. If Tirion stalls on rate limits, tell the human to switch Tirion's profile (Claude plan or Copilot) rather than shrinking the task.

## 9. Your first reply

1. Confirm you read CLAUDE.md, Idea.md and SETUP.md in 3 lines.
2. Show the current repo state in 2 lines.
3. Create `docs/STATUS.md` (milestone checklist from section 7, all unchecked), save prompt 01 to `docs/prompts/01-scaffold.md`, commit both as `docs: add status tracker and prompt 01`.
4. Output prompt 01 in one fenced block for the human to paste into Tirion.
