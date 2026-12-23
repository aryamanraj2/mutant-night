# Task 39c: No program or path from the command line

Context: SonarQube failed PR 35 (security rating C, 5 issues). `bin/cross-examine.ts` takes `--bash`, `--events` and `--target` from its arguments, then runs or opens whatever they name: S8701 (command injection) at `bin/cross-examine.ts:62` and `src/cross/judge.ts:138`, S8707 (path traversal) at `bin/cross-examine.ts:89`, `97` and `116`. The design was the orchestrator's. Remove the cause: the other commands take their directories from the settings `TARGET_DIR` and `NIGHT_RUNS_DIR`, and none runs a program named in an argument.

Build:
1. `bin/cross-examine.ts`
   - It takes no arguments. Export `main(argv: string[], env: NodeJS.ProcessEnv, bash?: string | undefined): Promise<number>`, where `bash` defaults to `findBash()`; tests use it for the case without a bash 5. Any argument prints the usage and returns 2. Usage: `TARGET_DIR=<checkout> NIGHT_RUNS_DIR=<runs dir> node bin/cross-examine.ts`.
   - The log is `events.jsonl` in `NIGHT_RUNS_DIR`, default `runs`, as in `bin/report.ts`. `TARGET_DIR` is required, absolute and an existing directory, as in `src/agents/real.ts`; it must have `index.js` and mocha as before.
   - `--bash` and `parseArgs` go away. When there is no bash 5, say so, list the places that were looked at, and return 2.
2. `src/cross/judge.ts`: export `findBash(candidates?: readonly string[]): string | undefined`. It returns the first path that exists and says it is bash 5 or newer. The default list is a constant: `/opt/homebrew/bin/bash`, `/usr/local/bin/bash`, `/usr/bin/bash`, `/bin/bash`. The version check lives here once; the first line of the report still shows the full version.
3. `test/cross-judge.test.ts`, `test/cross-examine.test.ts`: follow the change. Use `findBash()` instead of the copied `isBash5` and list, and fail when it finds nothing. New cases: `findBash` skips a missing file, a bash that is too old and a program that is no bash, and returns undefined for an empty list; an argument is refused; `TARGET_DIR` missing, relative and not a directory; no bash 5. Everything the tests checked before is still checked, except the `--bash` argument itself.
4. `README.md`: the command to repeat the check in `## Cross-examining the tests`. Say that it uses the first bash 5 it finds in the usual places.

Do not silence SonarQube in any way: no comments, no exclusions, no renaming to hide a flow. If you see another way a command line argument reaches a file or a program in these files, fix it too.

The constraints of `docs/prompts/39-cross-examine.md` still hold. Change only the files named above.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- node --test test/cross-judge.test.ts test/cross-examine.test.ts

Commit message (orchestrator uses it; do not commit yourself): fix: cross-examine takes no program or path from its arguments

Report back with: (1) what you changed, (2) the summary lines of the verify commands, (3) anything you were unsure about.
