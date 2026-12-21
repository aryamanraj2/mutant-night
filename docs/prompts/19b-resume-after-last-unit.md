# Task 19b: log the restart when the crew was killed after its last unit, and drop one cast

Context: you just built task 19 in this session; it is committed on `feat/log-anchor`. The flaky chaos test you found (`no crew.started or crew.resumed after kill 3`) is a real gap in `runCrew`, reproduced on main: Insomnia killed the crew right after the last `audit.accepted`, before `crew.done`. The restarted crew found nothing unfinished, so `runCrew` (`src/workflow/night.ts`) logged neither `crew.started` nor `crew.resumed`, and the night's timeline does not show that the restart picked up. The test is right; the code is not.

## Build
1. `src/workflow/night.ts`, `runCrew`: when `store.nextUnfinished()` is undefined at the start but `done > 0`, log `crew.resumed` with the message `picked up again: all <total> mutants already finished` and data `{ done, total, key: null, stage: "finished" }`. Do not log `crew.roles` in that case. Leave the two existing branches as they are. An empty store (total 0) logs nothing, as today.
2. `test/night.test.ts`: a crew run on a store where every unit is already accepted, rejected or stuck logs exactly one `crew.resumed` with that message and data, runs no unit, and returns `{ finished: 0 }`. Run this test against the old `runCrew` first and confirm it fails.
3. `src/log/anchor.ts`, `storedHeadHash`: replace `(parsed as { headHash?: unknown } | null)?.headHash` with narrowing that needs no cast (`typeof parsed === "object" && parsed !== null && "headHash" in parsed`).

Do not change `test/watchdog.test.ts` or any other existing assertion.

## Constraints
- TypeScript with erasable syntax only. Relative imports include the .ts extension. Tests use node:test and node:assert.
- No nested ternaries, no empty catch blocks, no unused imports, no casts to work around types.
- Every test run you start has a time limit (`--test-timeout=120000`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push. Leave changes uncommitted.

Create or change only: `src/workflow/night.ts`, `test/night.test.ts`, `src/log/anchor.ts`.

## Verify (paste the full output)
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-19b-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-19b-test.log
- for i in 1 2 3 4 5; do node --test --test-timeout=120000 --test-name-pattern="chaos on a 20-unit" test/watchdog.test.ts > /tmp/mn-19b-$i.log 2>&1; echo "run $i exit=$?"; done

Commit message (the orchestrator uses it): fix: log crew.resumed when a restart finds every unit finished

Report back with: (1) what you changed, (2) the verify output, (3) the output of the new night test against the old code.
