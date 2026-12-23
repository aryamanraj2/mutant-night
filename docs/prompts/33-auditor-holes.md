# Task 33: Close three holes around the Auditor

Context: An independent review and a 6-hour run (168 tests accepted) found three holes. None was hit in that run.
1. A crew SIGKILLed during `git add`, `git commit` or `git reset` leaves `index.lock` in the worktree's git directory. Every later git command in that worktree fails, so the mutant crash-loops the crew.
2. Gates 1 and 2 check the diff, then the test suite runs (gates 3 to 5), then `commitAll` stages and commits everything. A file written while the tests ran is committed without any check.
3. A test that only reads the source text, such as `assert(readFileSync('lib/a.js', 'utf8').includes('n >= 1'))`, passes gates 1 to 5: it passes on the original and fails on the mutant without testing any behaviour.

Build:
1. `src/git/worktree.ts`
   - In `ensureWorktree`, when the worktree is reusable, delete a leftover `index.lock` of that worktree before any other git command changes it, whether `fresh` is true or false. Get its path with `git rev-parse --git-path index.lock` run in the worktree, resolved against the worktree directory (git may print a relative path). `fs.rmSync(..., { force: true })`.
   - Only that worktree's own `index.lock`. Never touch a lock of the main repository or of another worktree.
   - A short comment saying why it is safe: the crew lock allows one crew at a time, and the Hunter kills an orphaned Tirion before it calls this. Check in `src/agents/hunter.ts` that `killOrphanTirion` really runs before `ensureWorktree`; if it does not, say so in the report and do not change hunter.ts.
2. `src/agents/auditor.ts`, `runGates`
   - After every gate has passed and right before `commitAll`, run gates 1 and 2 once more on the current worktree (the same functions, no copy of their logic). If one fails, go through `failGate` with that gate's number and the reason prefixed with `after the tests ran: `.
   - Nothing may run between this second check and the commit.
3. `src/agents/auditor.ts`, gate 2
   - Add to the patterns that may not appear in added lines: `readFileSync`, `readFile(`, `createReadStream`, `child_process`. Keep the existing identifier-boundary rule. The reason text keeps its present form (`forbidden pattern "<pattern>" added in <file>`).
4. Tests, in the existing files:
   - `test/worktree.test.ts`: with a real git repository, create a worktree, write an `index.lock` into its git directory, then `ensureWorktree` with `fresh: true` succeeds, and with `fresh: false` a following `changedFiles` and `commitAll` succeed; an `index.lock` in the main repository's own git directory is still there afterwards; a worktree without a leftover lock works as before.
   - `test/auditor.test.ts`: a test command that writes an extra file outside the test directory while it runs makes `runGates` fail at gate 1 with the prefixed reason, nothing is committed on the branch, and the mutant is sent back or rejected as for any other failed gate; a test command that writes `.skip(` into the new test file while it runs fails at gate 2 the same way; a normal test still passes and is committed. `checkPatch` rejects each new pattern in an added line, accepts it in a context line and in a removed line, and accepts an identifier that only ends with the pattern, such as `myreadFileSync`.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`. No new settings and no new dependencies.
- Change only the files named above.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- A leftover `index.lock` in a mutant's worktree no longer stops the crew.
- What is committed is what gates 1 and 2 checked.
- A test that reads files or starts processes is refused at gate 2.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): fix: recheck the diff before the commit, refuse source-reading tests, clear a stale git lock

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
