# Task 13: The crew runs all six Auditor gates

Context: merged on main: the real crew (`night-shift --real`, task 12: `src/agents/real.ts` builds the Hunter and the Auditor from env) and Auditor gate 6 (task 11: `audit` in `src/agents/gate6.ts` runs gates 1 to 5, pushes the mutant branch to the fork, finds or opens the PR, stores its URL, polls the SonarQube Cloud PR quality gate, then `accepted` or `rejected`). The crew's `audit` tool still calls `runGates` (gates 1 to 5 only), so a mutant that passes them stays `auditing`. This task switches it to `audit`, so every unit ends in a final status and the crew can run a whole queue. See docs/Idea.md section 5 ("Auditor gates", "Crash safety").

Work in the worktree you were opened in (`~/mn-crew6`), on branch `feat/crew-gate6`. Do not switch branches. Run `npm ci` once before anything else.

## Build

### 1. `src/agents/real.ts`
- `RealConfig` gets:
  ```ts
  baseBranch: string;          // TARGET_BASE_BRANCH, required, e.g. "master"
  sonarProjectKey: string;     // TARGET_SONAR_PROJECT_KEY, required, e.g. "aryamanraj2_picomatch"
  sonarToken: string;          // SONAR_TOKEN, required; never printed, logged or put in an error message
  sonarUrl?: string;           // SONAR_URL, optional (unset: gate6's default https://sonarcloud.io)
  gh: string[];                // GH_COMMAND, default "gh", split on whitespace
  pollIntervalMs: number;      // GATE6_POLL_INTERVAL_MS, default 20000
  pollTimeoutMs: number;       // GATE6_TIMEOUT_MS, default 900000
  ```
  Same validation style as the existing fields (errors name the var; a missing `SONAR_TOKEN` error says `SONAR_TOKEN is required` and nothing more).
- `realAgents(...).audit(key)` calls `audit(gate6Deps, key)` from `./gate6.ts` with `githubRepo: config.repo`, `baseBranch`, `gh`, `sonar: { projectKey, token, baseUrl: sonarUrl }`, `poll: { intervalMs, timeoutMs }`. `runGates` is no longer imported here.

### 2. `bin/night-shift.ts`
The `crew.done` line says `queue empty: <n> finished in this run` only when `store.nextUnfinished()` is undefined after the run. Otherwise it says `stopped after <n> units (--max-units)`. Same event type, add `{ finished, stoppedByLimit }` to its data.

### 3. `src/agents/hunter.ts`
When an attempt ends with `kind: "retry"`, log `hunt.retry_attempt` (`mutant <key 8>: attempt <n> failed: <reason>`, data `{ key, attempt, reason }`) before bumping the attempt counter. Today the reason is lost (a real run retried attempt 1 with nothing in the log). No other Hunter change. Add one assertion to an existing retrying test in `test/hunter.test.ts` that the event is logged with the reason.

### 4. `.env.example`
Add `TARGET_BASE_BRANCH=master`, `TARGET_SONAR_PROJECT_KEY=aryamanraj2_picomatch` (comment: the target fork's SonarQube Cloud project, read for gate 6; `SONAR_PROJECT_KEY` above is this repo's own project), and the optional `SONAR_URL`, `GH_COMMAND`, `GATE6_POLL_INTERVAL_MS`, `GATE6_TIMEOUT_MS` commented out with their defaults. Update the `GITHUB_TOKEN` comment: gate 6 uses the local `gh` login; the token is not read yet.

### 5. Tests
- `test/real.test.ts`: the new vars (required ones missing, bad numbers, defaults, `GH_COMMAND` splitting). Assert that no error message contains the token value.
- `test/night-shift.test.ts`: both `crew.done` wordings.
- `test/real-crew.test.ts`: keep both existing tests passing (they end `rejected` at gate 4, before gate 6). Give them the new env vars. Add, sharing the existing helpers:
  - Fixture additions: a bare repo at `<tmp>/remotes/fake/picomatch.git` set as the target repo's `origin` (and pushed `master` so the base branch exists there), `GH_COMMAND="<node> <test/fixtures/fake-gh.ts>"` with `FAKE_GH_STATE` in the temp dir, `SONAR_URL` pointing at a `node:http` server the test starts on `127.0.0.1` port 0, `SONAR_TOKEN=sq-test-token`, `GATE6_POLL_INTERVAL_MS=100`, `GATE6_TIMEOUT_MS=30000`. The server answers `GET /api/qualitygates/project_status` with `{ projectStatus: { status } }`, where the test controls `status` (start at `NONE`, switch to `OK`), and records the requests it got.
  - A killing suite: a second suite script that exits 1 when `lib/scan.js` differs from the committed original (compare file contents) and 0 otherwise, after creating its `suite-started` file. With it, gate 4 passes.
  - **Accepted end to end:** run `--real --max-units 1` with the killing suite and the server answering `OK`: exit 0, the mutant ends `accepted` with `prUrl` `https://github.com/fake/picomatch/pull/1`, the bare remote has the mutant branch, fake gh has one PR, the server saw `pullRequest=1` and `Authorization: Bearer sq-test-token`, and `audit.pr_opened` and `audit.accepted` are logged.
  - **SIGKILL while polling the gate:** server answers `NONE`. Spawn the crew, wait until the store shows `prUrl` set (wait on the store, not only on the log), SIGKILL it, switch the server to `OK`, run again to completion. Assert: fake Tirion called exactly once over both runs, fake gh state has exactly one PR, `pr create` appears once in `<state>.args`, the mutant ends `accepted`, `attempts` is 1, `crew.resumed` has `stage: auditing`, and `verifyFile(<runs>/events.jsonl).ok` is true.
  - No run log file and no captured child output contains `sq-test-token`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync). Tests use the made-up token `sq-test-token`.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Tests set their own git identity through env (author and committer) for every git call, theirs and the child's; CI has no global git config.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used.
- Never run the real `tirion`, `gh`, Stryker, SonarQube or the picomatch fork from tests.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. (Git inside temp test repos is fine.) Leave all changes uncommitted.

Create or change only: `src/agents/real.ts`, `bin/night-shift.ts`, `src/agents/hunter.ts`, `.env.example`, `test/real.test.ts`, `test/night-shift.test.ts`, `test/hunter.test.ts`, `test/real-crew.test.ts`. Do not change the store, the Auditor, gate 6, the workflow, the worktree module, the watchdog or the fixtures. If one needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/real.ts` at 85% lines or more.
- `test/real-crew.test.ts` passes with no global git config, 3 times in a row.
- `git status --short` shows only files from the list above.

## Verify (run each from `~/mn-crew6` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-13-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-13-test.log
- npm run coverage > /tmp/mn-13-cov.log 2>&1; echo "exit=$?"; grep -E "All files|real.ts|hunter.ts|night-shift" /tmp/mn-13-cov.log
- H=$(mktemp -d); for i in 1 2 3; do HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H node --test --test-timeout=120000 test/real-crew.test.ts > /tmp/mn-13-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-13-$i.log; done
- grep -rl "sq-test-token" /tmp/mn-13-*.log || echo "token not in logs"
- pgrep -lf "fake-tirion|fake-gh|suite" || echo "no leftover processes"

Commit message (the orchestrator uses it; do not commit yourself): feat: crew runs all six auditor gates

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
