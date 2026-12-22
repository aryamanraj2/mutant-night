# Task 29b: Two Coach fixes

Context: Task 29 is built and its changes are uncommitted in this worktree. A live check with the real Tirion worked, and showed two problems.

Build:
1. Relative runs directory. `NIGHT_RUNS_DIR` defaults to `runs`, so `workDir` can be relative. Tirion then gets `--cd runs/coach` while its working directory is already `runs/coach`, fails with "no such file or directory", and every brief is skipped. In `src/agents/coach.ts`, resolve `workDir` to an absolute path once and use that for the directory, `--cd` and `cwd`.
2. The Coach cannot see the code. In both live answers it said it could not tell which exact value to assert. `coachInput` gets the source of the mutated file as a parameter and shows the lines from 10 before the range to 10 after it, numbered, between its own marker lines (`----- BEGIN SOURCE -----` and `----- END SOURCE -----`). Export `numberedExcerpt` from `src/agents/hunter.ts` with an optional context-lines argument (default 3, so the Hunter's prompt does not change) and reuse it. In `src/agents/real.ts`, read the original file from the mutant's commit (`git show <commit>:<file>` through the `git` helper), not from the working tree, which may hold a changed copy. The fake Coach passes a fixed one-line source.
3. The skip reason hid the cause of problem 1: it only said "Tirion busy". Add the first non-empty line of stderr (at most 200 characters) to the reasons for a transient failure and for rejected flags.
4. `test/night.test.ts` imports from `../src/agents/fake.ts` and `../src/store/db.ts` twice: merge the imports.
5. Tests: a relative `workDir` gives an absolute `--cd` and the same `cwd`; `coachInput` with the source excerpt, near the start and the end of a file; the real `coach.input` reads the committed source although the working tree copy is changed; the new skip reasons.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Relative imports include the .ts extension.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No new dependencies.
- Do not run git add, git commit or git push. Leave all changes uncommitted.
- Never open .env or .env.example. Never run the real `tirion` or `gh`. Work only inside this worktree. The SonarQube MCP tools are not available here; do not look for them.

Verify (run each as its own plain command, no command substitution, no pipes or redirects, and paste the summary output):
- npm run typecheck
- npm test

Commit message (orchestrator uses it; do not commit yourself): feat: a Coach agent turns each rejection into advice for the next hunt

Report back with: (1) what you changed in 3 lines, (2) output of the verify commands, (3) anything you were unsure about.
