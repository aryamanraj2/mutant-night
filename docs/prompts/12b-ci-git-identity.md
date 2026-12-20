# Task 12b: real-crew test fails on CI, no git identity

Context: task 12 is committed on `feat/wire` (PR #11). CI fails 2 tests in `test/real-crew.test.ts`, both with:
```
not ok 43 - --real runs one mutant through the real Hunter and Auditor
  error: 'Command failed: git -c commit.gpgsign=false commit -q -m init'
not ok 44 - --real survives a SIGKILL during the audit without repeating the Hunter
  error: 'Command failed: git -c commit.gpgsign=false commit -q -m init'
```
Root cause: the `GIT_AUTHOR_*` / `GIT_COMMITTER_*` identity (lines 73 to 76) only goes into `childEnv` for the crew. The test's own `execFileSync("git", ...)` helper (line 52) runs without it. It passes locally only because this Mac has a global git identity; the CI runner has none.

Work in the worktree you were opened in (`~/mn-wire`), on branch `feat/wire`. Do not switch branches.

## Change
`test/real-crew.test.ts` only: the test's own git calls get the same identity, for example by passing `env: { ...process.env, GIT_AUTHOR_NAME: ..., ... }` to the `execFileSync` in the helper on line 52 (reuse one constant for the identity, used by both the helper and `childEnv`). Do not rely on any global git config.

## Constraints
- TypeScript with erasable syntax only. Tests use node:test and node:assert.
- No nested ternaries, no empty catch blocks, no unused imports or variables.
- Every test run has a time limit, runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave the change uncommitted.

## Done when
The test passes with no global git config (this reproduces CI):

## Verify (run each from `~/mn-wire` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- H=$(mktemp -d); HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H node --test --test-timeout=120000 test/real-crew.test.ts > /tmp/mn-12b.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-12b.log
- npm test > /tmp/mn-12b-all.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-12b-all.log

Commit message (the orchestrator uses it; do not commit yourself): test: real-crew test sets its own git identity

Plan first in 2 lines, then build.

Report back with: (1) what you changed in 1 to 2 lines, (2) the full output of the verify commands, (3) anything you were unsure about.
