# Task 42: Put a swapped && or || in brackets

Context: Gate 4 puts the bug into the code by pasting Stryker's replacement text over the original range (`applyMutant` in `src/agents/auditor.ts`). Stryker replaces a node of the syntax tree, so for it the replacement stays one unit. As text it does not: in `prev && (a || b) && c`, replacing `prev && (a || b)` with `prev || a || b` gives `prev || a || b && c`, which is a different bug, because `&&` binds tighter than `||`. We compared both ways for all 2,537 mutants of picomatch's `lib/parse.js` and `lib/scan.js`: only `LogicalOperator` mutants differ (26 of them), and brackets around their replacement make all of them right. For night2 this touched 2 of the 168 accepted tests; both also catch the real bug, checked separately.

Build:
1. `src/agents/hunter.ts`: `export function replacementCode(m: Pick<Mutant, "mutatorName" | "replacement">): string`. Returns `(${m.replacement})` when `mutatorName` is `LogicalOperator`, otherwise `m.replacement` unchanged. One comment line says why: only this mutator can put a weaker operator next to its neighbours. Do not bracket others: `({})` instead of an empty block `{}` changes the meaning.
   - `buildHuntPrompt` names the replacement with `JSON.stringify(replacementCode(m))`, so Tirion proves its test against the same bug.
2. `src/agents/coach.ts`: `coachInput` does the same.
3. `src/agents/auditor.ts`: `applyMutant` takes `mutatorName` too and inserts `replacementCode(m)`. Import it from `./hunter.ts`.
4. Tests:
   - `test/auditor.test.ts`: `applyMutant` on `if (prev && (a || b) && c) {}` with a `LogicalOperator` mutant on `prev && (a || b)` gives `if ((prev || a || b) && c) {}`. An empty block and a `case` label are inserted as they are. A gate 4 test where the difference decides: with source `module.exports = (p, a, c) => p && a && c;`, the mutant on `p && a` replaced by `p || a`, and a test that only fails for `p || a && c` but passes for `(p || a) && c` (find the input, for example `p` true, `a` false, `c` false), gate 4 must say that the test does not kill the mutant. Use the helpers the file already has for gate tests. Add `mutatorName` to the existing calls that now need it.
   - `test/hunter.test.ts` and `test/coach.test.ts`: the prompt shows the brackets for a `LogicalOperator` mutant.

Do not change `mutantKey`, the store, the saboteur or the report: the stored replacement stays as Stryker wrote it.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Never import or install anything from @omega/*. No new dependencies or settings.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`.
- Change only the files named above.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- Gate 4, the Hunter's prompt and the Coach's prompt all describe the bug Stryker planted.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- node --test test/auditor.test.ts test/hunter.test.ts test/coach.test.ts

Commit message (orchestrator uses it; do not commit yourself): fix: gate 4 tests the exact bug Stryker planted

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
