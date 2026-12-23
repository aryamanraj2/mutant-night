# Task 40: The cross-examination in the README

Context: `bin/cross-examine.ts` (task 39) is built. The orchestrator ran it on the 168 accepted tests of the 6-hour run and saved its output, unchanged, as `runs/night2/cross-examination.txt`. Take every number from that file. Do not change it.

Build, in `README.md` only:
1. A short section `## Cross-examining the tests` after `## Results of the 6-hour run`:
   - The problem in two sentences: the Hunter treats the original code as correct, so if the code has a bug, a test can lock it in.
   - What the command does: it runs the accepted tests again, records every `isMatch` question and answer, and asks bash 5 the same question. Bash shares no code with picomatch. No model is involved, and nothing is rejected because of it.
   - The result as a small table: confirmed, differs by a known rule, may lock in a bug, not checkable. Say in plain words what the two known rules are and why most tests cannot be checked (72 never call `isMatch` but look at picomatch's parser or regex output; others use features bash does not have in the same form).
   - What it does not show: only that bash agrees with the answers it could be asked about, not that the rest is right.
   - The command to repeat it, with `runs/night2/events.jsonl`, a checkout of `aryamanraj2/picomatch` with its dependencies installed, and an absolute path to bash 5. Link the full output.
2. `## Next steps`: keep the Prospector as not built, and say what it adds to the cross-examination: looking for bugs in the original code itself, not only at the accepted tests.
3. `## Repo layout`: add `src/cross/`.

Style: plain, short sentences for a reader who has not seen the project. No sales language. Never write that the tests are proven right or free of bugs.

Constraints:
- Change only `README.md`.
- Never open `.env` or `.env.example`.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Commit message (orchestrator uses it; do not commit yourself): docs: cross-examination of the accepted tests

Report back with: (1) what you changed in 3 to 6 lines, (2) anything you were unsure about.
