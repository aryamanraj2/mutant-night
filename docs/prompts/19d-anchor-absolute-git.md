# Task 19d: start git by absolute path in anchor.ts (SonarCloud S4036, second try)

Context: 19c set a fixed PATH, but SonarCloud still fails PR #18 on the same issue, now at the `execFile("git", ...)` call in `runGit`:
`typescript:S4036 src/log/anchor.ts: Make sure the "PATH" variable only contains fixed, unwriteable directories.`
The rule ("OS commands should not rely on PATH resolution") wants the command started by an absolute path. Its compliant example is `cp.exec('/usr/bin/file.exe')`.

## Build
1. `src/log/anchor.ts`: add `const GIT_BIN = "/usr/bin/git";` with a one-line comment (absolute path, so the command never depends on PATH; git is at /usr/bin/git on macOS and on the Ubuntu CI runner). `runGit` calls `execFile(GIT_BIN, args, ...)`. Keep the fixed `GIT_PATH` in `gitEnv`, because git itself starts helpers such as the credential helper.
2. `test/anchor.test.ts`: keep the fake-git test from 19c as it is. No other test changes are needed.

Do not mark the issue as a false positive or add any suppression comment. Change nothing else.

## Constraints
- TypeScript with erasable syntax only. No casts, no unused imports.
- Every test run you start has a time limit (`--test-timeout=120000`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push. Leave changes uncommitted.

Create or change only: `src/log/anchor.ts`.

## Verify (paste the full output)
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-19d-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-19d-test.log

Commit message (the orchestrator uses it): fix: start git by absolute path in the anchor

Report back with: (1) what you changed, (2) the verify output.
