# Task 13b: Gate 6 waits for the analysis of the commit it pushed

Context: task 13 is committed on `feat/crew-gate6`. The orchestrator ran `night-shift --real --max-units 1` against the real fork. The crew picked mutant 30de62a2, whose branch already had PR #1 from an earlier run. Gate 6 force-pushed a new commit (59828cc) and logged `accepted, PR #1, quality gate PASSED` a few seconds later. SonarQube Cloud's last analysis of PR #1 was still of the old commit 1b956f6 (`api/project_pull_requests/list` showed `commit.sha` 1b956f6…, analysisDate 05:26Z; the push was at 05:54Z). `readQualityGate` reads `api/qualitygates/project_status?pullRequest=1`, and that endpoint answers for whatever commit was analyzed last. So any mutant whose PR already exists is accepted on a stale result. Every overnight run after the first one will hit this, because branches and PRs from earlier runs stay on the fork. See docs/Idea.md section 5 ("Auditor gates").

Work in the worktree you were opened in (`~/mn-crew6`), on branch `feat/crew-gate6`. Do not switch branches.

## Build

### 1. `src/agents/gate6.ts`
- `readQualityGate(deps: Gate6Deps, prNumber: number, headSha: string): Promise<GateStatus>` (new third parameter). It first sends `GET <baseUrl>/api/project_pull_requests/list?project=<projectKey>` with the same `Authorization: Bearer <token>` header. The response shape is `{ pullRequests: Array<{ key: string; commit?: { sha?: string } }> }`. Find the entry with `key === String(prNumber)`. If there is none, or its `commit.sha` is not `headSha`, return `{ state: "pending" }` without calling `project_status`. Only when the SHAs match, read `project_status` exactly as today. Both requests handle errors as today: 401 or 403 throws `SonarQube rejected the token (HTTP <n>)`, a network error, other non-2xx status or bad JSON is `pending`, and the token never appears in an error or a log line.
- `audit()` finds the SHA once per call with `git rev-parse refs/heads/<branch>` in `deps.repoDir`, where `<branch>` is the mutant's `mutant/<first 12 of key>` branch (the same name `ensureWorktree` uses). It does this on both paths: right after `publishPr` and when resuming with a stored `prUrl`. The pushed branch is this local branch, so its head is the commit SonarQube must have analyzed. Pass it through `pollQualityGate` to `readQualityGate`.
- `publishPr` log message: when `pr.reused` is true, say `mutant <key 8>: PR #<n> reused on <repo>`. Otherwise keep `… opened on …`. Event type and data stay the same.
- Do not change the timeout behavior (the ponytail comment stays).

### 2. `test/gate6.test.ts`
Make the fake fetch route by pathname, so `project_pull_requests/list` and `project_status` have separate replies. Update existing tests to the new signature and routing without weakening them. Add:
- The PR list shows an older SHA, then the pushed SHA: pending first, then `OK` gives `accepted`. Assert that `project_status` was not called while the SHA was stale.
- The PR is missing from the list: pending, and at the timeout the mutant is `rejected` with the timeout reason.
- 401 on the list request throws the token-rejected error, and the message does not contain the token.
- The resume path (stored `prUrl`) also waits for the pushed SHA.
- A reused PR logs `reused`.

### 3. `test/real-crew.test.ts`
- The fake SonarQube server also answers `GET /api/project_pull_requests/list`. It returns `{ pullRequests: [{ key: "1", commit: { sha } }] }`, where `sha` is the current `refs/heads/mutant/*` object name in the bare remote (read it with git inside the handler, through the existing identity env) unless the test sets `sonar.staleSha`, in which case it returns that instead.
- Accepted test: also assert that the server got at least one `project_pull_requests/list` request with `project=<SONAR_PROJECT>` and the bearer token.
- SIGKILL test: start the server at `status: "OK"` with `staleSha: "0".repeat(40)` (in place of `NONE`). After the kill, clear `staleSha` and run again. Everything else it asserts stays the same. This proves the crew does not accept on a stale analysis even when the gate says OK.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code. Tests use the made-up token `sq-test-token`.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Tests set their own git identity through env (author and committer) for every git call, theirs and the child's; CI has no global git config.
- Never work around a type error with a cast or a variable.
- Never run the real `tirion`, `gh`, Stryker, SonarQube or the picomatch fork from tests.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/agents/gate6.ts`, `test/gate6.test.ts`, `test/real-crew.test.ts`.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/gate6.ts` at 90% lines or more.
- `test/real-crew.test.ts` passes with no global git config, 3 times in a row.
- `git status --short` shows only the three files above.

## Verify (run each from `~/mn-crew6` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-13b-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-13b-test.log
- npm run coverage > /tmp/mn-13b-cov.log 2>&1; echo "exit=$?"; grep -E "All files|gate6.ts" /tmp/mn-13b-cov.log
- H=$(mktemp -d); for i in 1 2 3; do HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H node --test --test-timeout=120000 test/real-crew.test.ts > /tmp/mn-13b-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-13b-$i.log; done
- grep -rl "sq-test-token" /tmp/mn-13b-*.log || echo "token not in logs"

Commit message (the orchestrator uses it; do not commit yourself): fix: gate 6 waits for the analysis of the pushed commit

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
