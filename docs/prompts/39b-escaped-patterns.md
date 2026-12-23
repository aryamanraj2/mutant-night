# Task 39b: Patterns with only escaped special characters

Context: You were right about `FILE_SCRIPT` in `src/cross/judge.ts`, and it was the orchestrator's mistake. Bash leaves a word alone when it has no active special character, so with a real file `x/a\*` never matches the file `x/a*`. That gives a false "may lock in a bug", and when picomatch wrongly says no, it hides a real difference as "agrees".

Build:
1. `src/cross/judge.ts`
   - A pattern without an unescaped `*`, `?`, `[` or `(` names exactly one text. Compare it with `TEXT_SCRIPT`, also when the input or pattern has a slash or the input starts with a dot: with nothing special in the pattern, `[[ ]]` is exact.
   - `FILE_SCRIPT` is then only used for patterns with an active special character, so remove its literal comparison (`if [[ $2 != ... ]]; then r=yes; fi;`).
   - Use one helper for the pattern with its escaped characters blanked out, here and in `patternReason`.
   - The check that keeps a path inside the temporary directory stays.
2. `test/cross-judge.test.ts`, more cases for `askBash`: `x/a*` against `x/a\*` is yes, `x/ab` against `x/a\*` is no, `.a` against `\.a` is yes, `a/b` against `a/b` is yes, `a/[b]` against `a/\[b\]` is yes, `x/a*` against `*/a\*` is yes, `x/ab` against `*/a\*` is no. Adjust the existing case for a path outside the directory only if it needs it, and keep what it checks.

The constraints of `docs/prompts/39-cross-examine.md` still hold. Change only these two files.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- node --test test/cross-judge.test.ts test/cross-examine.test.ts

Report back with: (1) what you changed, (2) the summary lines of the verify commands, (3) anything you were unsure about.
