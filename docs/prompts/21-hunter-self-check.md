# Task 21: Hunter proves its test kills the mutant; spread the queue

Context: In the Dec 22 run on `lib/parse.js` the Auditor rejected 16 tests in a row at gate 4 ("the new test does not kill the mutant"). The rejections are correct (checked by hand). Two causes: `buildHuntPrompt` never asks Tirion to check its test against the mutant, and the queue goes top to bottom, so the crew spends hours in the first helper functions of the file. Docs/Idea.md section 5 describes the Hunter and the Auditor. The Auditor does not change.

Build:
1. `src/agents/hunter.ts`
   - `buildHuntPrompt` (same signature): replace the rule "Never change source files, ..." with rules that say:
     - The final diff may only contain files under test/. Never change package.json, lockfiles, or the Stryker, mocha or coverage config.
     - Before finishing, prove the test: temporarily edit `<m.file>` to apply the replacement to exactly that range, run the test command, and confirm that your new test FAILS. Then restore `<m.file>` to the original code and confirm that the whole suite passes.
     - If your test still passes with the mutant applied, it is worthless: improve it and check again. Prefer calling the public API with an input that reaches the mutated line and asserting the exact output.
     - Do not use git to restore the file; undo the edit.
     Keep the .skip/.only rule, the EQUIVALENT rule and the closing sentence rule. Add to the EQUIVALENT rule: only claim it after trying at least two different inputs against the applied mutant.
   - Add an unexported helper `restoreSource(wt: Worktree, m: Mutant): Promise<void>` that runs `git(wt.dir, ["checkout", m.commit, "--", m.file])` with the existing `git` helper from `src/git/worktree.ts`. Call it (a) in `runAttempt` right after `ensureWorktree` and before the source is read, because a crash can leave the mutant applied, and (b) in `finishOk` before the EQUIVALENT check and before `changedFiles`, so a forgotten restore never reaches the Auditor. It must run before the transition to `auditing`.
   - "Tirion made no changes" must still be the retry reason when the only change was to `m.file`.
2. `src/store/db.ts`: `selectNext` orders by `key` instead of `rowid`. Keys are sha256 hashes, so this spreads the queue over the whole file and is stable across restarts. Add a one-line comment saying that. Units run one at a time, so an in-progress unit is still picked first after a restart; add a test that proves it.
3. Tests, in the existing test files for these modules:
   - prompt: contains the prove-the-test rule with the file name, and still has the test/ only, .skip/.only and EQUIVALENT rules.
   - a fake runner that leaves `m.file` mutated plus a new test: the hunt ends `auditing`, `m.file` equals the committed content, and only the test file is changed.
   - a fake runner that only changes `m.file`: retried with "Tirion made no changes", and `m.file` is restored.
   - a worktree left with the mutant applied before the hunt starts: the prompt Tirion receives shows the original source.
   - store: the next unit is the smallest key among open ones whatever the insert order; a unit in `hunting` or `auditing` is returned again after reopening the database.
   - Update existing tests only where they assert insert order. Do not weaken any assertion.

Interfaces you must match (existing, unchanged):
- `export function buildHuntPrompt(m: Mutant, source: string, testCommand: string): string`
- `export async function hunt(deps: HunterDeps, key: string): Promise<HuntOutcome>`
- `git(cwd: string, args: string[])` from `src/git/worktree.ts`
- `applyMutant` in `src/agents/auditor.ts` (use it in tests to apply a mutant)

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Change only `src/agents/hunter.ts`, `src/store/db.ts` and their tests (plus other tests that assert insert order). Never open .env or .env.example. Work only inside this worktree; a live run uses ~/mutant-night and ~/nightshift-runs, so do not touch either.

Done when:
- Every case above has a passing test, and the Auditor code is unchanged.

Verify (run each as its own command and paste output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: Hunter proves its test against the mutant, queue spreads over the file

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
