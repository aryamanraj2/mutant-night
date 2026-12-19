# Task 07b: the mutant key must include the end position

Context: task 07 is committed on `feat/saboteur` (PR #6). The orchestrator ran `bin/saboteur.ts` against the real picomatch fork: Stryker reported 514 mutants, but the store holds only 489 (359 killed, 130 survived instead of 136). 25 mutants share start line, start column, mutator and replacement with another mutant and differ only in their end position, for example line 23 col 10 `ConditionalExpression -> false` ends at 23:69 for one mutant and at 23:37 for another. `INSERT OR IGNORE` silently drops the second one. With the end position included, all 514 are unique.

Stay on branch `feat/saboteur` in this worktree. Do not switch branches.

## Fix

1. `src/store/db.ts`, `mutantKey()`: when both `endLine` and `endColumn` are numbers, hash `[repo, commit, file, line, column, mutatorName, replacement, endLine, endColumn]`. When either is missing, hash exactly the 7-field array it hashes today, so keys of inputs without an end position do not change.
2. `test/store.test.ts`: replace the test "mutantKey of a fixed input is unchanged and ignores end positions" with one that asserts: the fixed input without end positions still gives `5b62fca7b91c29c32c9cd3f476e330af0a43f475269456e9e365e47c683c795a`; the same input with `endLine: 11, endColumn: 9` gives a different key; with `endLine: 11, endColumn: 12` yet another; and an input with only `endLine` set gives the 7-field key.
3. `test/fixtures/stryker-report.json` and `test/saboteur.test.ts`: add one more `Survived` mutant that has the same start, mutator and replacement as an existing `Survived` one but a different end. Update the expected counts and assert that both mutants are stored as separate rows (the number of rows in the store equals `result.total`).

Nothing else changes.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code.
- Keep the SonarQube checks passing: no nested ternaries, no empty catch blocks, no unused imports or variables, cognitive complexity under 15 per function.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Change only: `src/store/db.ts`, `test/store.test.ts`, `test/fixtures/stryker-report.json`, `test/saboteur.test.ts`.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass.
- `git status --short` shows only the files above.

## Verify (run these and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -18

Commit message (the orchestrator uses it; do not commit yourself): fix: mutant key includes the end position

Report back with: (1) what you changed, in 2 to 4 lines, (2) the files changed, (3) the full output of the verify commands, (4) anything you were unsure about.
