# Mutant Night

Your tests have 100% coverage. Bugs still get past them.

Mutant Night is a crew of AI agents that works overnight. It plants small bugs in a codebase, finds the ones the test suite misses, has Tirion write a test that catches each one, and keeps a test only after an independent Auditor and the SonarQube quality gate approve it. The agents only add tests. They never change production code.

## Results of the 6-hour run

<!-- RESULTS: filled in after the run -->
| | |
|---|---|
| Hours unattended | TBD |
| Mutants accepted (tests added) | TBD |
| Rejected by the Auditor | TBD |
| Stuck | TBD |
| Insomnia kills, each resumed | TBD |
| Mutation score before / after | TBD |

The full log, hash chain and morning report are in `runs/`, verify with `node bin/verify-log.ts runs/<run>/events.jsonl`.

## How it works

The Saboteur finds the bugs the tests miss. The Hunter gets a test written for each one. The Auditor accepts or rejects that test. The Reporter writes up the night. A watchdog restarts the crew when it dies, and Insomnia kills it on purpose to prove that it resumes.

```
          watchdog: restarts the crew when it dies
  +--------------------------------------------------------+
  |  Saboteur  ->  Hunter  ->  Auditor  ->  Reporter       |
  +--------------------------------------------------------+
          Insomnia: SIGKILLs the crew at random times
```

- **Saboteur** (`src/agents/saboteur.ts`): runs StrykerJS on one target file and stores each surviving mutant in SQLite with a stable key. It reuses a cached report.
- **Hunter** (`src/agents/hunter.ts`, `src/agents/tirion-runner.ts`, `bin/tirion-worker.ts`): runs Tirion headless (`tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask`) under an Omega `SubagentSupervisor`, one git worktree per mutant. It retries with backoff, kills an orphaned Tirion on restart, and marks a mutant stuck after 3 attempts.
- **Auditor** (`src/agents/auditor.ts`, `src/agents/gate6.ts`): deterministic, no model. A test must pass all six gates:
  1. The diff touches only test files.
  2. No cheating patterns: `.skip`, `.only`, `xit`, removed assertions, lint or coverage ignore comments, changes to config or `package.json`.
  3. The new test passes on the original code.
  4. With the mutant applied, the tests fail.
  5. The full suite still passes.
  6. The Auditor opens a PR on the fork and waits for the SonarQube Cloud quality gate on that PR's own analysis (read from the SonarCloud web API).
- **Reporter** (`src/report/*`, `bin/report.ts`): morning report in HTML, a terminal summary and an optional Discord message. An Omega agent writes the summary. A summary built from the numbers is the fallback.
- **Workflow** (`src/workflow/night.ts`, `src/workflow/roles.ts`): Omega `defineWorkflow` and `AgentWorkflowRunner`, named Omega agents per stage with explicit tools and handoffs, atomic checkpoint files, and a durable tool journal so a finished step never runs twice.
- **Store** (`src/store/db.ts`): `node:sqlite`. The lifecycle is `survived -> hunting -> auditing -> accepted | rejected`, and `hunting -> stuck`. Every transition is one transaction, and illegal transitions throw.
- **Watchdog and Insomnia** (`bin/watchdog.ts`, `src/chaos/insomnia.ts`): the watchdog restarts the crew after a crash or a kill. With `CHAOS=1`, Insomnia SIGKILLs the crew at random times (by default every 5 to 25 minutes). `NIGHT_HOURS` sets the deadline.
- **Run log and anchor** (`src/log/runlog.ts`, `bin/verify-log.ts`, `src/log/anchor.ts`): a human-readable log plus hash-chained JSONL. `verify-log` detects an edited line. With `ANCHOR_MINUTES`, the watchdog pushes the head hash to a `runs/<date>-<dir>` branch, so a later rewrite of the log would not match it.

## Run it

You need:

- Node 22.18 or newer
- `gh`, logged in
- Tirion, installed and signed in
- A fork of the target with StrykerJS 8 configured and a JSON report, cloned locally with its dependencies installed
- A SonarQube Cloud project for that fork

Install:

```sh
npm ci
```

### Fake crew, no network

```sh
NIGHT_RUNS_DIR=/tmp/mutant-night-demo FAKE_STEP_MS=500 CHAOS=1 CHAOS_MIN_MINUTES=0.05 CHAOS_MAX_MINUTES=0.1 \
  node bin/watchdog.ts --seed-fake 20
```

This takes 20 made-up mutants through the workflow, with no Tirion, GitHub or SonarQube. Insomnia kills the crew every few seconds, the watchdog restarts it, and the log shows where each restart picked up. It ends with a morning report. Leave `OMEGA_MODEL` and `DISCORD_WEBHOOK_URL` unset to stay offline. Use an empty directory for each demo.

### Real night

Copy `.env.example` to `.env`, fill it in, and load it into your shell (quote values that contain spaces):

```sh
cp .env.example .env
set -a; . ./.env; set +a
```

A real run needs `TARGET_DIR` (absolute path to the fork), `TARGET_REPO` (`owner/name`), `TARGET_FILE`, `TARGET_TEST_COMMAND`, `TARGET_BASE_BRANCH`, `TARGET_SONAR_PROJECT_KEY` and `SONAR_TOKEN`. Then:

```sh
TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 ANCHOR_MINUTES=15 node bin/watchdog.ts --real
```

### Report and verify

The watchdog writes the report when the night ends. To build it again, or to check the log:

```sh
node bin/report.ts
node bin/verify-log.ts <runs dir>/events.jsonl
```

The runs directory is `runs/` unless `NIGHT_RUNS_DIR` says otherwise. The full checklist to go through before a run is in [docs/RUN-CHECKLIST.md](docs/RUN-CHECKLIST.md).

## AI tools used

- **[Tirion](https://www.tirioncode.com/)** is the main build tool. Tirion wrote all product code and tests from numbered prompts (`docs/prompts/01` to `20`), connected to SonarQube Cloud through the SonarQube MCP server. Models: Gemini until Dec 19, then Claude (Tirion's `claude-plan` profile).
- **Tirion is also the Hunter at run time**: the crew calls Tirion headless to write each test. During the runs it used Tirion's `chatgpt` profile.
- **Claude Code** is the orchestrator and reviewer only: it plans the tasks, writes the Tirion prompts, verifies each result (diff, typecheck, tests, coverage, CI, SonarCloud gate) and commits verified work. It writes no product code. Its rules are in [CLAUDE.md](CLAUDE.md).
- **[Omega](https://github.com/future-agi/omega)** (the code imports `@future-agi/omega-core` 1.4.0; `omega-sdk` and `omega-memory` are installed but not imported) runs the workflow, checkpoints, tool journal, the named agents and the Tirion supervisor. The Reporter's summary call uses Amazon Nova on AWS Bedrock through Omega, with a numbers-only fallback.
- **SonarQube Cloud** gates every PR to this repo (quality gate "Sonar way", never changed) and gates every test the crew proposes on the fork (gate 6).

## Quality

- [SonarQube Cloud project](https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night)
- [CI workflow](.github/workflows/ci.yml): typecheck, tests with coverage, SonarQube Cloud scan

The quality gate is the default Sonar way and was never edited, and coverage on new code stays at or above 80%.

## Repo layout

```
bin/            command line entry points: crew, watchdog, report, log check
src/agents/     Saboteur, Hunter, Auditor, fake agents
src/chaos/      Insomnia
src/git/        one worktree per mutant
src/log/        hash-chained run log and anchor
src/report/     morning report, terminal summary, Discord
src/store/      SQLite mutant store
src/workflow/   Omega workflow and agent roles
test/           node:test tests and fixtures
docs/           plan, setup, run checklist, prompts
runs/           logs and reports of real runs
```

## Team and license

Built for Night Shift by WeMakeDevs x Sonar x Future AGI.

MIT, see [LICENSE](LICENSE).
