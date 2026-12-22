# Task 28: Merge the pull request after SonarQube passes it

Context: Gate 6 opens a pull request on our fork, waits for SonarQube's quality gate on the pushed commit and marks the mutant `accepted`. The pull request then stays open for a person. Now the crew merges it itself, into the fork's base branch, and only after the gate passed on that exact commit. It is off unless `AUTO_MERGE=1`; with it off, nothing changes. Everything must survive a SIGKILL at any point.

Two facts to design around:
- Every mutant branch starts at the same old commit, while the base branch now moves forward. GitHub does not run `pull_request` workflows on a pull request that conflicts with its base, so SonarQube never analyzes it. Conflicts must therefore be impossible by construction: each test goes in its own new file.
- The merge happens while the mutant is still `auditing` with its `pr_url` stored. That row is the intent to merge, and GitHub is the record of whether it happened. A crew killed after the merge and before the store write runs `audit()` again, finds the PR already merged, and accepts the mutant. No schema change.

Build:
1. `src/agents/auditor.ts`:
   - `AuditorDeps.ownFile?: boolean` (default false). When true, gate 1 also requires, after `checkFiles` passes: every changed file is newly added compared with the worktree's `baseRef`, and its file name contains the first 8 characters of the mutant key. Find files that are not new with `git diff --cached --name-only --no-renames --diff-filter=a <baseRef>` (`changedFiles` has already staged everything).
   - Export a pure function for the rule: `checkOwnFile(files: string[], notNew: string[], key: string): GateResult`. Reasons: `put the test in its own new file, do not change an existing one: <file>` and `the test file's name must contain <key8>: <file>`. These go through `failGate` like any gate 1 failure, so the Hunter gets them back.
2. `src/agents/hunter.ts`:
   - `HunterDeps.ownFile?: boolean`. When true, the prompt replaces the rule "Add or change files only under the target's test directory (test/)." with one that says: put the test in one new file directly in test/, whose name contains `<key8>` and has the same extension and style as the test files next to it; do not change or delete any existing file. `buildHuntPrompt` gets an optional last argument `ownFile = false`. Without it the prompt is exactly the current one.
3. `src/agents/gate6.ts`:
   - `Gate6Deps.autoMerge?: boolean` (default false).
   - `findOrOpenPr` reuses only an OPEN pull request (`--state open`): a PR for the same branch merged or closed in an earlier run can never be analyzed again. Fix its comment.
   - `runGh` gets a 60 second timeout, so a hung `gh` cannot stall the night.
   - While polling, with `autoMerge` on and the gate pending, read the PR's `mergeable` (`gh pr view <n> --repo <githubRepo> --json mergeable`). `CONFLICTING` ends the wait and rejects through `failGate(..., 6, reason, false)` with the reason `the pull request conflicts with <baseBranch>, so SonarQube cannot analyze it`. Any other value, or a failing `gh`, means keep polling.
   - After the gate is `ok` and before the transition to `accepted`, with `autoMerge` on, call an exported `mergePr(deps: Gate6Deps, prNumber: number, headSha: string): Promise<MergeResult>` with `type MergeResult = { merged: true; commit: string } | { merged: false; reason: string }`:
     - It first reads `gh pr view <n> --repo <githubRepo> --json state,headRefOid,baseRefName,mergeable,mergeCommit`.
     - `state` MERGED with `headRefOid` equal to `headSha`: merged, `commit` is `mergeCommit.oid`. This is the crash retry, and also how a merge we just made is confirmed.
     - MERGED with another head, CLOSED, `baseRefName` not `deps.baseBranch`, `headRefOid` not `headSha`, or `mergeable` CONFLICTING: not merged, with a reason. No merge command is run.
     - Otherwise it runs `gh pr merge <n> --repo <githubRepo> --squash --match-head-commit <headSha>` and reads the PR again. At most 3 merge commands, 5 seconds apart through `deps.sleep` ("Base branch was modified" is a normal, short-lived answer). After the last one it reads once more, then gives up with the last error's first line as the reason.
     - A failing `gh pr view` counts as a failed try. `mergePr` never throws.
     - Never use `--admin`, `--auto` or `--delete-branch`.
   - A merge that fails is not a rejection: SonarQube passed the test, so the mutant is still accepted and the PR stays open.
   - One log event only, after the transition: `audit.accepted` as today, with these additions when `autoMerge` is on. Merged: the message ends with `, merged into <baseBranch>` and the data gets `merged: true, mergeCommit`. Not merged: the message ends with `, not merged: <reason>` and the data gets `merged: false, mergeReason`. With `autoMerge` off, message and data are exactly as today.
   - The outcome `{ verdict: "accepted", prUrl }` does not change.
4. `src/agents/real.ts`: `autoMerge: boolean` in `RealConfig` from `AUTO_MERGE` (`1` is on; unset, empty or `0` is off; anything else is a config error naming the variable). When on, pass `autoMerge: true` and `ownFile: true` to the gate 6 dependencies and `ownFile: true` to the Hunter's.
5. `src/report/data.ts` and `src/report/terminal.ts`: `night.merged`, the count of `audit.accepted` events whose data has `merged === true`, and one line `Merged after the quality gate passed: <n>` in the terminal report. Leave the HTML and Discord reports as they are.
6. Tests, in the existing test files of each module. `test/fixtures/fake-gh.ts` learns `pr view`, `pr merge` and `pr list --state`; keep its current modes working.
   - auditor: `checkOwnFile` on its own; `runGates` with `ownFile` for a new file with the key in its name, a new file without it, a changed existing file, a renamed existing file; without `ownFile` nothing changes.
   - hunter: the prompt with and without `ownFile`.
   - gate 6: merged after OK, with the exact `gh pr merge` arguments and never before the gate is OK; a failed or timed-out gate never merges; already merged at our commit (no merge command, accepted); merged at another commit, closed, wrong base, wrong head, conflicting (no merge command, accepted, not merged, reason logged); a merge that fails once and then works; a merge that always fails (3 commands, accepted, not merged); a merge command that reports an error although GitHub did merge; a conflicting PR while pending is rejected at once; a merged PR from an earlier run is not reused; with `autoMerge` off there is no `pr view` and no `pr merge` call.
   - crash test with a real child process, in the style of the crash tests in `test/night.test.ts` or `test/real-crew.test.ts`: a fake `gh` that records the merge and then SIGKILLs the process that called it. A second process runs `audit()` again on the same store, log and PR. The mutant is accepted once, exactly one `pr merge` command was run, there is one `audit.accepted` event with `merged: true`, and the log verifies.
   - real config: `AUTO_MERGE` values. report: `night.merged` and the terminal line.

Interfaces you must match: `failGate`, `runGates`, `readQualityGate`, `audit`, `FinalOutcome`, `Store` and `openRunLog` as they are.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (.env.example is updated in a separate task).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Every state change is one SQLite transaction, written before the next side effect.
- Change only the files named above and their test files and fixtures. No new dependencies. Never open .env or .env.example. Never run the real `gh`. Work only inside this worktree; node_modules is inside it. Never use pkill or killall: stop only processes your tests started, by pid.

Done when:
- All tests pass, and the crash test passes 3 times in a row.
- With `AUTO_MERGE` unset, behaviour is as before, except that a merged or closed PR is no longer reused.

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: merge the pull request once SonarQube passes its exact commit

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
