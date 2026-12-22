# Task 20: README for submission

Context: The product is built (tasks 01 to 19). The 6-hour run is going now (started Tue Dec 22, 13:17 IST, target `lib/parse.js` on the picomatch fork). The submission needs a README that says what the project does, how to run it, and which AI tools were used (docs/Idea.md section 11). The current README.md is a 21-line stub and its "AI tools used" section is out of date. This task rewrites README.md only. No code changes.

Build:
1. `README.md` (rewrite). Plain, short sentences. No marketing words, no emoji. Sections in this order:
   - **Title and pitch**: keep the first two paragraphs of the current README almost as they are (100% coverage still lets bugs through; crew plants bugs, Tirion writes a test for each one the suite misses, Auditor + SonarQube gate approve, agents only add tests).
   - **Results of the 6-hour run**: a placeholder block exactly like this, which the orchestrator fills in after the run:
     ```
     <!-- RESULTS: filled in after the run -->
     | | |
     |---|---|
     | Hours unattended | TBD |
     | Mutants accepted (tests added) | TBD |
     | Rejected by the Auditor | TBD |
     | Stuck | TBD |
     | Insomnia kills, each resumed | TBD |
     | Mutation score before / after | TBD |
     ```
     Then one line: the full log, hash chain and morning report are in `runs/`, verify with `node bin/verify-log.ts runs/<run>/events.jsonl`.
   - **How it works**: one short paragraph plus a text diagram of the pipeline `Saboteur -> Hunter -> Auditor -> Reporter`, with the watchdog and Insomnia around it. Then one bullet per part, 1 to 3 lines each, naming the file:
     - Saboteur (`src/agents/saboteur.ts`): runs StrykerJS on one target file, stores each surviving mutant in SQLite with a stable key; reuses a cached report.
     - Hunter (`src/agents/hunter.ts`, `src/agents/tirion-runner.ts`, `bin/tirion-worker.ts`): runs Tirion headless (`tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask`) under an Omega `SubagentSupervisor`, one git worktree per mutant, retries with backoff, kills an orphaned Tirion on restart, marks a mutant stuck after 3 attempts.
     - Auditor (`src/agents/auditor.ts`, `src/agents/gate6.ts`): deterministic, no model. List the six gates from docs/Idea.md section 5 "Auditor gates". For gate 6 say: opens a PR on the fork and waits for the SonarQube Cloud quality gate on that PR's own analysis (read from the SonarCloud web API).
     - Reporter (`src/report/*`, `bin/report.ts`): morning report HTML, terminal summary, optional Discord message; an Omega agent writes the summary and a summary built from the numbers is the fallback.
     - Workflow (`src/workflow/night.ts`, `src/workflow/roles.ts`): Omega `defineWorkflow` + `AgentWorkflowRunner`, named Omega agents per stage with explicit tools and handoffs, atomic checkpoint files, durable tool journal so a finished step never runs twice.
     - Store (`src/store/db.ts`): `node:sqlite`; lifecycle `survived -> hunting -> auditing -> accepted | rejected | stuck`; every transition is one transaction and illegal transitions throw.
     - Watchdog and Insomnia (`bin/watchdog.ts`, `src/chaos/insomnia.ts`): the watchdog restarts the crew after any exit; with `CHAOS=1` Insomnia SIGKILLs the whole crew at random times (default every 5 to 25 minutes); `NIGHT_HOURS` sets the deadline.
     - Run log and anchor (`src/log/runlog.ts`, `bin/verify-log.ts`, `src/log/anchor.ts`): human log plus hash-chained JSONL; `verify-log` detects any edit; with `ANCHOR_MINUTES` the watchdog pushes the head hash to a `runs/<date>-<dir>` branch so the log cannot be rewritten after the fact.
   - **Run it**: prerequisites (Node 22.18+, `gh` logged in, Tirion installed and signed in, a fork of the target with StrykerJS 8 configured), `npm ci`, copy `.env.example` to `.env` and fill it in, then:
     - fake crew, no network: `node bin/watchdog.ts` (say what it shows)
     - real night: `node bin/watchdog.ts --real` with `TARGET_FILE`, `NIGHT_HOURS`, `CHAOS=1`, `ANCHOR_MINUTES=15`
     - report: `node bin/report.ts`
     - verify: `node bin/verify-log.ts <runs dir>/events.jsonl`
     Point to `docs/RUN-CHECKLIST.md` for the full before-a-run checklist. Read `bin/*.ts` so every command and flag you write exists. Do not invent flags. **Do not open `.env` or `.env.example`** (your permission mode denies secret paths and the run fails). The variables in `.env.example` are: SONAR_TOKEN SONARQUBE_ORG SONAR_PROJECT_KEY SONARQUBE_MCP_URL OMEGA_MODEL GEMINI_API_KEY OPENROUTER_API_KEY OMEGA_MAX_RUN_USD GITHUB_TOKEN TARGET_DIR TARGET_REPO TARGET_FILE TARGET_TEST_COMMAND TARGET_BASE_BRANCH TARGET_SONAR_PROJECT_KEY TIRION_PROVIDER_PROFILE TIRION_BASE_MODEL AWS_PROFILE AWS_REGION DISCORD_WEBHOOK_URL REPORT_AT_END NIGHT_RUNS_DIR FAKE_STEP_MS WATCHDOG_RESTART_MS WATCHDOG_MAX_RESTARTS ANCHOR_MINUTES ANCHOR_REMOTE ANCHOR_REPO_DIR, plus commented ones CHAOS CHAOS_MIN_MINUTES CHAOS_MAX_MINUTES CHAOS_SEED NIGHT_HOURS. Use only these names.
   - **AI tools used** (replace the old section; these facts are exact, do not change them):
     - **Tirion** is the main build tool. Tirion wrote all product code and tests from numbered prompts (`docs/prompts/01` to `20`), connected to SonarQube Cloud through the SonarQube MCP server. Models: Gemini until Dec 19, then Claude (Tirion's `claude-plan` profile).
     - **Tirion is also the Hunter at run time**: the crew calls Tirion headless to write each test. During the runs it used Tirion's `chatgpt` profile.
     - **Claude Code** is the orchestrator and reviewer only: plans the tasks, writes the Tirion prompts, verifies each result (diff, typecheck, tests, coverage, CI, SonarCloud gate), commits verified work. It writes no product code. Rules in `CLAUDE.md`.
     - **Omega** (`@future-agi/omega-core`, `omega-sdk`, `omega-memory` 1.4.0) runs the workflow, checkpoints, tool journal, the named agents and the Tirion supervisor. The Reporter's summary call uses Amazon Nova on AWS Bedrock through Omega, with a numbers-only fallback.
     - **SonarQube Cloud** gates every PR to this repo (quality gate "Sonar way", never changed) and gates every test the crew proposes on the fork (gate 6).
   - **Quality**: links to the SonarQube Cloud project `https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night` and the CI workflow; one line that the gate is the default Sonar way and was never edited, and that coverage on new code stays at or above 80%.
   - **Repo layout**: a short tree of `bin/`, `src/*`, `test/`, `docs/`, `runs/`, one line each.
   - **Team and license**: "Built for Night Shift by WeMakeDevs x Sonar x Future AGI." and MIT.

Interfaces you must match: none (docs only). Every file path, command, env var and flag in the README must exist in this repo. Check each one.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Only README.md changes. No other file. No absolute personal paths (no /Users/...), no tokens, no webhook URLs.

Done when:
- README.md has every section above in that order, the results table is the exact placeholder, and every path/command/variable it names exists.

Verify (run and paste output):
- git status --short
- for f in $(grep -oE '(src|bin|docs|test)/[A-Za-z0-9_./*-]+' README.md | grep -v '\*' | sort -u); do test -e "$f" || echo "MISSING $f"; done
- npm run typecheck

Commit message (orchestrator uses it; do not commit yourself): docs: README for submission

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
