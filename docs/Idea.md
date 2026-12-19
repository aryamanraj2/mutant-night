# Mutant Night: the plan

This is the single source of truth for the team and for every AI agent working in this repo. Read all of it before writing code. If something here conflicts with a tool's docs, the tool's docs win; update this file.

Hackathon: **Night Shift** by WeMakeDevs x Sonar x Future AGI. Page: https://www.wemakedevs.org/hackathons/nightshift
Submission deadline: **Wed Dec 23, 2026, 11:59 PM IST**. We submit by Wed evening.

---

## 1. The idea in one paragraph

SonarQube tells you your code is clean. Nothing tells you whether your tests actually catch bugs. Mutant Night is a crew of Omega agents that, every night, plants small bugs (mutants) in a target codebase, finds the ones the test suite misses (survivors), hands each survivor to Tirion to write a test that catches it, and only keeps a test after an independent Auditor and the SonarQube quality gate approve it. The agents only ever add tests. They never change production behaviour. In the morning you get a report: mutation score before and after, every new test, every rejection, and what needs a human.

**Insomnia** is the second half. A chaos agent randomly SIGKILLs the crew all night. A watchdog restarts it. The log proves the crew resumed every time without repeating finished work. The log is hash-chained so anyone can verify it was not edited.

Pitch line: *"Your tests have 100% coverage. 136 bugs still get past them. We fix that while you sleep."*

---

## 2. Hard rules (break one and we cannot win)

1. Project **built with Tirion** (main tool) and agents **run on Omega**. Other AI tools (Claude Code, ChatGPT, Codex) are allowed only as secondary tools and must be listed in README under "AI tools used".
2. All code written during Dec 17 to 23. Nothing copied from before. (Our pre-hackathon scratch experiments stay out of this repo.)
3. Repo public, open-source license, README, **zero secrets committed**. `.env` is gitignored; `.env.example` has placeholders only.
4. `main` must pass the event's SonarQube quality gate. We never edit or weaken the gate.
5. Agents run **unattended for 6+ consecutive hours**, with a timestamped log in `runs/`. If the agents ask a human anything during the run and we answer, the streak is broken. Design so nothing ever prompts.
6. Demo video 3 minutes or less: Tirion building with SonarQube checks, agents running, the pull-the-plug test, the morning report.
7. No employer code or data.
8. No faked logs or staged demos. Every number we show must come from a real run.

---

## 3. How we are scored (finalists, out of 100)

| Category | Points | Judge | What wins it for us |
|---|---|---|---|
| Tirion + SonarQube | 25 | Sonar | Tirion wrote the code. SonarQube issues visibly found and fixed in history. Gate passes on real code. |
| Omega | 25 | Future AGI | Clear agent roles with handoffs. Progress saved, nothing repeated after restart. Long readable run log. |
| Tools together | 20 | Both | "Best" tier: every code change goes through Tirion, nothing merges until SonarQube passes. Tie-breaker. |
| Would a team run it | 20 | WeMakeDevs | Agents only add tests, never touch production code. Auditor rejects cheating. |
| Demo video | 10 | WeMakeDevs | Clear, under 3 min. |
| Bonus: Best Morning Report | AirPods 5 each | WeMakeDevs | Honest, useful, fun. Shows rejections, not just wins. |
| Bonus: Best social post | Keychron keyboard | WeMakeDevs | X post with a real clip. |

Judges run the pull-the-plug test themselves on finalists. Insomnia exists so we have already passed it dozens of times.

---

## 4. Targets (measured on Dec 16 with StrykerJS, one core file each)

| Library | File | Weekly npm downloads | Line coverage | Mutation score | Survivors | Stryker time |
|---|---|---|---|---|---|---|
| **picomatch** (primary) | `lib/scan.js` | 785M | ~100% | 73.5% | 136 | 117 s |
| **qs** (secondary) | `lib/stringify.js` | 299M | 99.96% | 92.7% | 50 | 76 s |
| yargs-parser | compiled parser | 421M | 99.5% | 84.8% | 225 | 165 s |
| node-semver | `classes/range.js` | 1.29B | 100% | 90.7% | 54 | 267 s |
| validator.js | `src/lib/isURL.js` | 40M | 100% | 90.9% | 28 | 78 s |
| cookie | `src/index.ts` | 376M | 98.2% | 92.9% | 25 | 100 s |

We work on **forks** under our GitHub account (`aryamanraj2/picomatch`, `aryamanraj2/qs`), never directly on upstream. Humans decide in the morning which accepted tests to send upstream as PRs. Agents never open upstream PRs.

Why picomatch: weakest tests, whole suite runs in under 1 second, plain JS. 136 survivors x 2 to 3 min of Tirion time each fills a full night with real work.
Why qs: responsive maintainer (44 PRs merged in 6 months), so upstreamed tests may land before judging. Shows the crew is not tuned to one repo.

---

## 5. Architecture

```
                         ┌──────────────── watchdog (bin/watchdog.ts) ────────────────┐
                         │  spawns the crew, restarts it on any exit, never exits     │
                         │                                                            │
   chaos (Insomnia) ───► │   crew process (bin/night-shift.ts, one Omega workflow)    │
   SIGKILLs the crew     │                                                            │
   at random intervals   │   Scout ─► Saboteur ─► Hunter ─► Auditor ─► Reporter       │
                         └────────────────────────────────────────────────────────────┘
                                         │ every step writes │
                              SQLite state (runs/state.db) + hash-chained log (runs/)
```

### The agents

| Agent | Uses a model? | Job | Output |
|---|---|---|---|
| **Scout** | No | Ask SonarQube (MCP) which target files are riskiest: high cognitive complexity, uncovered lines, open issues. Rank them. | Ordered file list |
| **Saboteur** | No (stretch: LLM semantic mutants) | Run StrykerJS on one file at a time in the target fork. Parse the JSON report. Store every survivor. | Survivor rows in SQLite |
| **Hunter** | Yes, via Tirion | For one survivor: create a git worktree on a fresh branch, call `tirion --prompt` with the mutant diff, surrounding code, existing tests and the Sonar context. Tirion writes a test that should kill the mutant. | A test diff on a branch |
| **Auditor** | No, deterministic | Gate the Hunter's work (checks below). Push branch, open PR on our fork, wait for SonarQube quality gate on the PR via MCP. Merge into the night branch only if everything passes. | accepted / rejected(reason) / stuck |
| **Reporter** | Small LLM call for the summary voice | Build the morning report from SQLite and the log. | `runs/morning-report.html`, Discord message, terminal summary |
| **Chaos** (Insomnia) | No | Separate process. Picks a random delay (e.g. 5 to 25 min), SIGKILLs the crew process. Logs each kill. | Kill events |

Handoffs: each agent's output row is the next agent's input. The Omega workflow moves one unit of work through the stages. Units are independent, so a crash only ever affects the unit in flight.

### Auditor gates (all must pass)

1. The diff touches **only test files**. Any change to production code: reject.
2. No cheating patterns in the diff: `.skip`, `.only`, `xit`, deleted or weakened assertions, `NOSONAR`, `istanbul ignore`, `c8 ignore`, changes to coverage or Stryker config, changes to `package.json` scripts. Reject with the exact reason.
3. The new test **passes** on the original code.
4. With the mutant applied, the new test **fails** (it kills the mutant).
5. The full suite still passes.
6. PR on our fork passes the **SonarQube quality gate** (read via MCP `get_project_quality_gate_status`, never bypassed).

Only then merge into the fork's `night/<date>` branch. Rejections are logged and appear in the morning report ("Tirion tried to skip a test at 04:12. Rejected."). That honesty is the point.

### Mutant lifecycle (SQLite `mutants` table, `status` column)

```
queued ─► tested ─► killed            (tests already catch it, nothing to do)
                └─► survived ─► hunting ─► auditing ─► accepted
                                   │            └─► rejected (reason)
                                   └─► stuck (Tirion failed 3x, or thinks it is equivalent) ─► "Needs you"
```

Primary key: a stable hash of `repo + commit + file + line + column + mutatorName + replacement + endLine + endColumn` (the end position is needed: on picomatch 25 of 514 mutants share everything else with another mutant). Stryker's numeric ids are not stable across runs; never use them as keys.

### Crash safety (this is what Future AGI judges)

1. Every state transition is a single SQLite transaction (`node:sqlite`, built into Node 22.18+). Write the new status **before** starting the next side effect.
2. On start, the crew reads SQLite and continues from the first unit that is not finished. Finished units are never touched again.
3. The unit in flight when killed is retried. Every side effect must be idempotent:
   - git worktree/branch names derive from the mutant key, so a retry reuses or recreates the same branch.
   - Before opening a PR, check whether one already exists for that branch.
   - Tirion calls: store `session_id` from Tirion's result JSON; on retry, either `--resume <session_id>` or start fresh on a clean worktree.
4. Use Omega's workflow checkpointing (`defineWorkflow` + `AgentWorkflowRunner` with an `onEvent` handler that writes `workflow.checkpointed` events atomically: write tmp file, then rename). Omega 1.4 warns `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` when tool calls can re-run on resume; set up the durable tool journal (see Omega docs) so in-flight tool steps do not re-run.
5. The log line after a restart must say where it picked up: `03:13 system picked up again from mutant 47 of 136 (stage: auditing)`.

### Logs

- `runs/night-shift.log`: human readable, one line per event, like:
  ```
  02:14  saboteur  scan.js: 514 mutants, 136 survived
  02:41  hunter    mutant 12: Tirion wrote 1 test (2m 10s)
  02:43  auditor   mutant 12: accepted, PR #9, quality gate PASSED
  03:12  chaos     killed the crew (kill 4 of the night)
  03:13  system    picked up again from mutant 13 of 136 (stage: hunting)
  ```
- `runs/events.jsonl`: one JSON object per event, each with `ts`, `agent`, `type`, `data`, `prevHash`, `hash` where `hash = sha256(prevHash + canonical JSON of the rest)`. Every 15 minutes the crew commits the current head hash to a `runs/<date>` branch and pushes it. That timestamps the chain on GitHub, so nobody can rewrite the night afterwards.
- `bin/verify-log.ts` re-computes the chain and prints OK or the first broken line. Show this in the demo.

### Morning report

Opens with the scariest survivor in plain English:
> "If anyone changed `>=` to `>` on line 88 of scan.js, all 1,998 tests would still have passed. Fixed at 03:40."

Then: mutation score before and after, mutants caught / survived / killed by new tests / equivalent / stuck, number of Insomnia kills and "0 steps repeated", Auditor rejections with reasons, links to every PR, and a **Needs you** section.

Delivery: `runs/morning-report.html` (one-page dashboard with a timeline of the night), a Discord webhook message, and a terminal summary. Stretch: a 45-second voice note where the Saboteur and the Hunter recap the night as rivals.

---

## 6. Tech decisions

- **Language:** TypeScript using only erasable syntax (no enums, no namespaces, no parameter properties), run directly with Node 22.18+ type stripping. `tsc --noEmit` for type checks. No build step.
- **Node:** 22.18 or newer. Repo has `.nvmrc` = `22`.
- **Omega packages (npm):** `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`, pinned to `1.4.0`. **Never install anything from the `@omega/*` scope.** Omega's own docs and cookbook import `@omega/core`; those are private monorepo aliases. Translate every `@omega/core` import to `@future-agi/omega-core`.
- **Omega references:** https://github.com/future-agi/omega cookbook recipes `39-crash-safe-workflow` (checkpoint + SIGKILL + resume), `41-nightly-scheduled-agent`, `45-triage-handoff-desk`, `46-planner-solver-verifier-team`, `52-supervise-cli-subagents` (wrap a CLI as a supervised worker; this is how we call Tirion). All five were verified working against the public `@future-agi/*` 1.4.0 packages.
- **Calling Tirion from Omega:** headless mode:
  ```
  tirion --prompt "<task>" --cd <worktree> --format result-json \
         --prompt-permission-mode fail-on-ask --timeout 600
  ```
  JSON result on stdout (`final_text`, `outcome`, `session_id`, `usage`); progress on stderr. Exit codes: `0` ok, `1` stopped / refused / provider error, `2` bad flags, `3` unknown session, `75` provider connection dropped (retry with backoff), `130`/`143` killed or timed out. Wrap it with Omega's `CommandSubagentRunner` / `SubagentSupervisor` + `FileSubagentSessionStore` (recipe 52) for timeouts, cancellation and durable sessions. Recipe 52 feeds the task on **stdin**, but Tirion wants `--prompt`, so use a tiny wrapper script that reads stdin and passes it as `--prompt`.
  `LocalSandbox({ inheritEnv: false })` strips env vars: pass what Tirion needs explicitly, and if shell confinement is on, allow `~/.tirion` as writable.
- **Models for Tirion:** while building, each person signs Tirion into their own plan (OpenAI ChatGPT sign-in for a GPT plan, "Anthropic · Claude plan" for Claude Pro). For the overnight run, the Hunter runs Tirion on an **AWS Bedrock** provider profile (Claude Sonnet or Haiku, paid from AWS credits), so subscription usage caps cannot stall the crew. Set an AWS Budgets alert before the run and check real cost with Tirion's `/cost` during the 1-hour test.
- **Retries:** even on Bedrock, the Hunter must treat exit `75`, exit `1` with a rate-limit message, and timeouts as "wait and retry" with exponential backoff (cap ~15 min), never as "ask a human". Waiting is fine for the 6-hour rule. Prompting is not.
- **Omega's own model:** connect with `omega login`, option 4 (OAuth / subscription), signed in with **GitHub Copilot**. Never option 1 (Claude Code as Omega's code worker): Tirion is our only code worker. Omega's model is used only for the Reporter summary and stretch features. Set `providerDefaults: false` and a `spendBudget: { maxRunUsd }` cap on every agent that uses a model.
- **StrykerJS** runs inside the target fork, not in this repo. Pin versions per target:
  - Babel 7 repos (validator.js): `@stryker-mutator/core@8`. Stryker 9 ships Babel 8 and breaks them.
  - Vitest repos: use `@stryker-mutator/vitest-runner` with `coverageAnalysis: "perTest"`. The command runner failed on cookie.
  - picomatch (mocha) and qs (tape): command runner works. Use the JSON reporter and parse `mutants[]` where `status === "Survived"`.
- **SonarQube MCP (cloud hosted, no Docker):** `https://api.sonarcloud.io/mcp` (EU). Connect with Omega's MCP HTTP client. Headers: `Authorization: Bearer <SONAR_TOKEN>`, optional `SONARQUBE_ORG`, `SONARQUBE_TOOLSETS: issues,quality-gates,measures,projects,rules`, and **`SONARQUBE_READ_ONLY: true`** (agents must never be able to mark issues as false positive). Tools we use: `get_project_quality_gate_status`, `search_sonar_issues_in_projects`, `get_component_measures`, `show_rule`, `list_pull_requests`. Verify exact names against https://docs.sonarsource.com/sonarqube-mcp-server/ before coding.
- **Tests and coverage for this repo:** `node:test` + `c8` producing `coverage/lcov.info`. The default quality gate needs 80% coverage on new code, so every module ships with tests. Keep agents testable with Omega's keyless test helpers (`@future-agi/omega-core/testing`: `scriptedModel`, `liveOrScripted`) and a fake `tirion` script.
- **SonarQube Cloud:** organization `aryamanraj2`, project key `aryamanraj2_mutant-night`, region EU, quality gate Sonar way (never edit it). Automatic Analysis is off; analysis runs from CI.
- **CI:** GitHub Actions runs type check, tests with coverage, then SonarQube Cloud scan with `SONAR_TOKEN`. Not Automatic Analysis (it does not import coverage).
- **Mac must not sleep during the run:** start the run with `caffeinate -dimsu` and keep the laptop on power.

---

## 7. Repo layout (target)

```
bin/
  night-shift.ts        crew entry: runs the Omega workflow until the queue is empty or time is up
  watchdog.ts           parent process: restarts the crew on any exit
  chaos.ts              Insomnia: random SIGKILLs of the crew
  verify-log.ts         checks the hash chain
  tirion-worker.sh      stdin -> tirion --prompt wrapper
src/
  agents/scout.ts saboteur.ts hunter.ts auditor.ts reporter.ts
  workflow/night.ts     defineWorkflow, checkpoint handler
  store/db.ts           node:sqlite schema + transitions
  log/runlog.ts         night-shift.log + hash-chained events.jsonl
  sonar/mcp.ts          SonarQube MCP client
  git/worktree.ts       worktrees, branches, PRs (via gh)
  report/html.ts discord.ts
test/                   node:test files, fake tirion, fixtures
runs/                   real run logs (committed after a run), state.db is gitignored
docs/Idea.md            this file
nightshift.config.json  targets, time budget, chaos interval, model choice
```

---

## 8. Setup (every teammate, about 20 minutes)

1. **Node 22.18+**
   ```sh
   nvm install 22 && nvm alias default 22 && node -v   # must print v22.18 or higher
   ```
2. **GitHub CLI:** `brew install gh && gh auth login`. Accept the collaborator invite to this repo.
3. **Tirion** (Sonar's coding agent, our main build tool):
   ```sh
   curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh
   ```
   Open a new terminal, run `tirion`, and pick the provider for your plan: **OpenAI** then ChatGPT sign-in for a GPT plan, or **Anthropic · Claude plan** for Claude Pro. The machine that runs the overnight crew also needs an **AWS Bedrock** provider profile (`/config provider-profiles`). Docs: https://www.tirioncode.com/docs/
4. **Omega CLI:**
   ```sh
   npm i -g @future-agi/omega && omega --version && omega doctor
   ```
   `omega login`: choose option 4 and sign in with GitHub Copilot (or your own subscription). Never option 1.
5. **Clone and install:**
   ```sh
   gh repo clone aryamanraj2/mutant-night && cd mutant-night && npm install
   cp .env.example .env    # fill in values; never commit .env
   ```
6. **SonarQube in Tirion:** Vortex is not available on the free SonarQube plan and is not required. Connect the SonarQube MCP server in Tirion instead (`/config mcp-servers`, Add SonarQube). Full steps in [SETUP.md](SETUP.md) section 6.
7. **Work loop:** branch per feature, build with Tirion, push, open PR, wait for SonarQube check, merge. Commit small and often: Sonar judges look at the history of issues found and fixed. Screen-record a couple of Tirion sessions for the demo.
8. **Never add AI co-author trailers to commits** (no `Co-Authored-By` lines).

---

## 9. Who owns what

| Person | Owns |
|---|---|
| Aryaman | Omega workflow, SQLite store, checkpoints, run log + hash chain, watchdog, Insomnia, SonarQube Cloud setup |
| Teammate 1 | Scout + Saboteur: SonarQube MCP client, Stryker integration per target, survivor parsing |
| Teammate 2 | Hunter + Auditor + Reporter: Tirion wrapper, worktrees/PRs, cheating detection, morning report |

Interfaces between parts are the SQLite schema (`src/store/db.ts`) and the event log API (`src/log/runlog.ts`). Agree those first; then everyone builds in parallel against fakes.

---

## 10. Schedule

| Day | Done means |
|---|---|
| Sat Dec 19 | Repo, SonarQube, CI green. Store + run log + workflow skeleton with fake agents. Crash + resume test passes. |
| Sun Dec 20 | Real Saboteur on picomatch, real Hunter calling Tirion, Auditor gates. One mutant goes end to end. |
| Mon Dec 21 | Reporter, hash-chain verify, chaos + watchdog. 1-hour daytime run. **First 6-hour run Monday night.** |
| Tue Dec 22 | Fix what broke. Second 6-hour run Tuesday night if needed. Humans pick tests to upstream. |
| Wed Dec 23 | Demo video, README polish, submit by evening. |

---

## 11. Definition of done for submission

- [ ] Public repo, license, README (what it does, how to run, AI tools used), `.env.example`, no secrets
- [ ] SonarQube Cloud project link, `main` passing the untouched quality gate
- [ ] `runs/` with a real 6+ hour unattended log, hash chain verifies
- [ ] Pull-the-plug test on video: kill mid-job, restart, resumes from the saved step, nothing repeated
- [ ] Morning report shown in the demo
- [ ] Demo video 3 minutes or less
- [ ] Feedback form filled at submission
- [ ] Every team member registered on the hackathon page
