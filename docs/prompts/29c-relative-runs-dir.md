# Task 29c: A relative runs directory must work

Context: Task 29b made the Coach's work directory absolute, but a live check with a relative runs directory still failed. The cause is older than the Coach and also hits the Hunter: `createTirionRunner` in `src/agents/tirion-runner.ts` passes a relative `pidFile` to `bin/tirion-worker.ts`, which runs in another directory, so the worker dies with `ENOENT ... open 'runs/tirion.pid.<pid>.tmp'` before Tirion starts. `NIGHT_RUNS_DIR` defaults to `runs`, so the default setup is broken.

Build:
1. `src/agents/tirion-runner.ts`: `createTirionRunner` resolves `opts.runsDir` to an absolute path once and uses that for the directory, the pid file and the session store. The supervisor id stays the same.
2. `src/agents/real.ts`: `realConfigFromEnv` returns `runsDir` and `worktreesDir` as absolute paths (`path.resolve`), also when `NIGHT_WORKTREES_DIR` is relative. Git runs in the target repository, so a relative worktree path would land there.
3. `src/agents/coach.ts`: keep the `path.resolve` from task 29b as it is.
4. Tests:
   - `test/tirion-runner.test.ts` (or the existing test file of the runner): with a relative `runsDir` and a `cwd` in another directory, a harmless command runs through the real worker, exits 0 and gives its output. This test must fail without the change. Do not use `process.chdir`; build the relative path with `path.relative(process.cwd(), dir)`.
   - `test/real.test.ts`: relative `runsDir` and relative `NIGHT_WORKTREES_DIR` come back absolute. Change existing expectations only where they compared a relative path.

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
