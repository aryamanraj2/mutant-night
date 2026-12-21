# Task 19c: run git from a fixed PATH in anchor.ts (SonarCloud S4036)

Context: PR #18 fails the SonarCloud quality gate (security rating B) on one issue:
`typescript:S4036 src/log/anchor.ts line 66: Make sure the "PATH" variable only contains fixed, unwriteable directories.`
`runGit` starts `git` by name with an env built from `opts.env`/`process.env`, so the PATH that finds git comes from outside. Other modules do not pass `env` to `execFile`, which is why they are not flagged.

## Build
1. `src/log/anchor.ts`, `gitEnv`: after spreading the base env, set `PATH` to a fixed constant, `const GIT_PATH = "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin"`, with a one-line comment (fixed system directories, so a writable directory earlier in the caller's PATH cannot shadow git). Everything else in `gitEnv` stays as it is.
2. `test/anchor.test.ts`: one test that a base env with `PATH` set to a directory holding a fake `git` script (prints nothing and exits 1) still anchors successfully. That proves the fixed PATH wins. Write the fake script with `fs.writeFileSync` and mode `0o755`, in a temp dir.

Do not mark the issue as a false positive or add any suppression comment. Do not change other files.

## Constraints
- TypeScript with erasable syntax only. Tests use node:test and node:assert. No casts, no empty catch blocks, no unused imports.
- Every test run you start has a time limit (`--test-timeout=120000`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push. Leave changes uncommitted.

Create or change only: `src/log/anchor.ts`, `test/anchor.test.ts`.

## Verify (paste the full output)
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-19c-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-19c-test.log

Commit message (the orchestrator uses it): fix: run git from a fixed PATH in the anchor

Report back with: (1) what you changed, (2) the verify output.
