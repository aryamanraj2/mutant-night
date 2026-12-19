# Task 04b: fix SonarQube S2871 in runlog.ts (quality gate failed on PR #3)

Context: Task 04 is committed (`876a6ed`) on branch `feat/runlog` and pushed as PR #3. CI build is green, but the SonarCloud quality gate fails: new reliability rating D because of one CRITICAL bug:

```
typescript:S2871  src/log/runlog.ts:33
Provide a compare function that depends on "String.localeCompare", to reliably sort elements alphabetically.
```

The line is `for (const key of Object.keys(src).sort()) {` in `sortValue`. Do NOT switch to `localeCompare`: the hash must not depend on the machine's locale. Do NOT mark the issue as false positive or add a NOSONAR comment.

Fix:
1. `src/log/runlog.ts`: give that `.sort()` an explicit code-unit comparator. Object keys are always unique, so two keys are never equal: use `.sort((a, b) => (a < b ? -1 : 1))`. Add a one-line comment above it: `// Code-unit order, not localeCompare: the hash must not depend on locale.` Change nothing else in the file.
2. `test/runlog.test.ts`: only if needed to keep 100% branch coverage on `runlog.ts` (the existing nested-key test likely covers both comparator branches already; check the coverage report). Add one assertion that `canonicalJson({ b: 1, B: 2, a: 3 })` equals `{"B":2,"a":3,"b":1}` (uppercase sorts before lowercase in code-unit order; localeCompare would not do this).

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code.
- Keep the SonarQube checks passing. No suppressions.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Only change: `src/log/runlog.ts`, `test/runlog.test.ts`.

Done when:
- `npm run typecheck`, `npm test`, `npm run coverage` pass, `runlog.ts` still 100% branches.
- `git status --short` shows only those two files.

Verify (run and paste the output):
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -8
- npm run coverage 2>&1 | tail -8

Commit message (orchestrator uses it; do not commit yourself): fix: explicit key comparator in canonicalJson (Sonar S2871)

Report back with: (1) the changed lines, (2) verify output, (3) anything you were unsure about.
