# Task 39: Cross-examine the accepted tests with bash

Context: The Hunter treats the original code as correct, so a test it writes can lock in a bug that already exists. Bash 5 is a judge that does not share picomatch's code. This task builds a separate, read-only command that runs the accepted tests of a finished run, records every `isMatch(input, pattern, options)` call and its answer, and asks bash the same question. It does not touch the crew, the store or the report. See `docs/PLANNED.md`, Job A.

The orchestrator tried the idea on the 168 accepted tests of `runs/night2`: 96 of them call `isMatch`, 176 calls in total, and bash can judge 80 of those. So "cannot be checked" is a normal result, and must be reported as openly as the others.

Build:
1. `src/cross/recorder.ts`: loaded into the target's mocha with `--require`. An ES module without top-level await.
   - Reads `CROSS_TARGET` (absolute path of the target checkout) and `CROSS_ANSWERS` (output file).
   - Loads `<CROSS_TARGET>/index.js` with `createRequire` and replaces `isMatch` on the object it exports, in place, so tests that load it later get the wrapper. The wrapper calls the original, appends one JSON line to the output file, and returns the original's answer unchanged. If the original throws, nothing is recorded and the error goes on.
   - The line: `{ file, input, pattern, options, answer, unguarded }`. `file` is the base name of the running test's file (from an exported `mochaHooks.beforeEach`, `this.currentTest.file`), or null outside a test. In `options`, a function becomes the string `"<function>"`. `unguarded` is the original's answer for the same call with `maxExtglobRecursion: false` added, computed only when the pattern contains `(`; otherwise, and when that call throws, null.
2. `src/cross/judge.ts`:
   ```ts
   export interface Answer { file: string | null; input: unknown; pattern: unknown; options: Record<string, unknown> | null; answer: boolean; unguarded: boolean | null }
   export type Verdict =
     | { kind: "agrees" }
     | { kind: "known-rule"; rule: string }
     | { kind: "suspect"; bash: boolean }
     | { kind: "not-checkable"; why: string };
   export function notCheckable(a: Answer): string | undefined;
   export function askBash(bash: string, input: string, pattern: string, dot: boolean): boolean | undefined;
   export function judge(bash: string, a: Answer): Verdict;
   export type TestVerdict = "confirmed" | "known-rule" | "suspect" | "not-checkable";
   export function testVerdict(verdicts: Verdict[]): TestVerdict;
   ```
   - `notCheckable` returns the reason, in plain words, for the first of these that holds:
     - input or pattern is not a string, or is empty; either contains a NUL character
     - an option other than: `capture` or `strictBrackets` (any boolean), `dot` (any boolean), and `windows`, `nobrace`, `posix` set to `false`. Name the option in the reason.
     - the pattern contains a quote (`"` or `'`): bash takes quotes in a variable as text
     - the pattern has a brace list or range, an unescaped `{` with a `,` or `..` before the next `}`: bash does not expand braces that come from a variable
     - the pattern starts with `!` and the next character is not `(`: negation is picomatch's own
     - the pattern has an unescaped `(` that does not follow `?`, `*`, `+`, `@` or `!`, or contains `(?:`, `(?=`, `(?!` or `(?<`: a regular expression group
     - the pattern has an unescaped `|` outside parentheses
     - the pattern contains `[:`: POSIX classes are off by default in picomatch
     - the input cannot be the name of a file in an empty directory: it starts or ends with `/`, or a part between slashes is empty, `.` or `..`
   - `askBash` never builds a command from the data. Both scripts below are fixed strings; input and pattern are passed as positional arguments. `spawnSync(bash, ["--noprofile", "--norc", "-c", script, "judge", input, pattern, dot ? "dot" : ""], ...)`, environment only `LC_ALL=en_US.UTF-8`, timeout 5 s with SIGKILL. It returns undefined when bash fails, times out or prints anything but `yes` or `no`; `judge` turns that into `not-checkable` with the reason "bash gave no answer".
     - No slash in input or pattern, and the input does not start with a dot: compare as text.
       `shopt -s extglob; if [[ $1 == $2 ]]; then echo yes; else echo no; fi`
     - Otherwise with a real file, because in `[[ ]]` a star crosses slashes and matches a leading dot. Make a new temporary directory, create only that file in it (with its parent directories), run bash there, and remove the directory in a `finally`. Check that the resolved path is inside the temporary directory before creating anything.
       `shopt -s extglob globstar nullglob; [[ $3 == dot ]] && shopt -s dotglob; IFS=; r=no; if [[ $2 != *[*?[\(]* && $1 == $2 ]]; then r=yes; fi; for m in $2; do if [[ $m == "$1" ]]; then r=yes; fi; done; echo $r`
   - `judge`, for a checkable answer: `agrees` when bash gives the same answer. Otherwise `known-rule` when one of these explains it, else `suspect`:
     - `unguarded` equals bash's answer: "picomatch takes risky repeated extglobs as plain text (option maxExtglobRecursion)"
     - input and pattern are the same text and the answer is true: "in picomatch a path that is the same text as the pattern always matches"
   - `testVerdict`: `suspect` if any verdict is, else `known-rule` if any is, else `confirmed` if any agrees, else `not-checkable`. No verdicts at all is `not-checkable`.
3. `bin/cross-examine.ts`, usage: `cross-examine --events <events.jsonl> --target <checkout> --bash <absolute path>`; all three are required. Export `main(argv: string[]): Promise<number>` like the other commands.
   - Exit 2 with a message for bad arguments, a `--bash` that is not an absolute path or is older than bash 5, or a target without `index.js` or `node_modules/mocha/bin/mocha.js`.
   - The log must pass `verifyFile`, else exit 1. The accepted keys are the `data.key` of its `audit.accepted` events. The test of a key is the one file in `<target>/test` whose name contains the first 8 characters of the key. A key with no file or with more than one is listed as missing and never dropped silently.
   - Runs `process.execPath <target>/node_modules/mocha/bin/mocha.js --reporter dot --require <recorder> <files>` in the target, with the environment from `src/agents/child-env.ts` plus the two variables, and a 5 minute limit. If the tests do not pass, exit 1 with the end of their output: an answer only counts when its test passes.
   - Writes nothing in the target and nothing next to the log; the answers file is in a temporary directory that is removed.
   - Prints plain text to stdout:
     - the bash version, the number of accepted tests and the number of `isMatch` calls recorded
     - the four test counts, which with the missing ones add up to the accepted tests: confirmed ("bash gives the same answer to every question we could ask"), differs by a known rule, may lock in a bug, not checkable
     - every `suspect` and every `known-rule` answer: test file, input and pattern as JSON strings, options, picomatch's answer, bash's answer, and the rule
     - why answers were not checkable, counted per reason, and how many tests never call `isMatch`
     - the last line says what this does not show: bash and picomatch differ on purpose in places, so a difference is a question for a person, and nothing is rejected because of it.
   - Exit 0 also when there are suspects.
4. Tests, `test/cross-judge.test.ts` and `test/cross-examine.test.ts`:
   - Every reason of `notCheckable`, each next to a similar pattern that is checkable (an escaped brace, `!(a)`, `@(a|b)`).
   - `askBash` with a real bash 5: the first of `/opt/homebrew/bin/bash`, `/usr/local/bin/bash`, `/usr/bin/bash`, `/bin/bash` that is version 5 or newer; fail when there is none. Cases: a star does not cross a slash, `**` does, a leading dot with and without `dot`, a literal path, `!(a)/b` against `x/y/b`, an extglob, an input and a pattern that would run a command if they were ever put into a script (`$(touch pwned)`, a semicolon, backticks), with a check that no file was created.
   - A bash that hangs or prints something else: a small script as `--bash`.
   - `judge` and `testVerdict`: every kind, and their order.
   - The whole command against a target built in a temporary directory: an `index.js` with a small `isMatch` that has a planted bug, a few test files, and a tiny `node_modules/mocha/bin/mocha.js` that supports `--require`, `describe`, `it` and `mochaHooks.beforeEach`. The planted bug must come out as "may lock in a bug" and the correct answers as confirmed. Also: failing tests, a key without a file, a broken log, bad arguments, and that the target directory is unchanged afterwards.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Never import or install anything from @omega/*. No new dependencies or settings.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%; the recorder runs in a child process, so its environment must keep `NODE_V8_COVERAGE` when it is set. No skipped or `.only` tests, no coverage or lint suppressions, no weakened assertions.
- No secrets in code. Never open `.env` or `.env.example`.
- Create only the files named above. Nothing that exists changes.
- Keep functions small (SonarQube cognitive complexity at most 15), avoid duplicated blocks, and keep regular expressions simple (SonarQube flags ones that can backtrack badly); a small scanner over the characters is better than a clever expression.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- One command answers, for each accepted test of a run: confirmed, differs by a known rule, may lock in a bug, or not checkable.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- node --test test/cross-judge.test.ts test/cross-examine.test.ts

Commit message (orchestrator uses it; do not commit yourself): feat: cross-examine accepted tests with bash

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) likely SonarQube issues you found and how you fixed them, (5) anything you were unsure about.
