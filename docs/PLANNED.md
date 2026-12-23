# Planned: Prospector (Job A approved, Job B and the Omega agent not now)

# Prospector: cross-examines tests and hunts bugs that already exist

THE PROBLEM
Our Hunter treats the original code as correct. If the code says 2 + 2 = 5, it writes a test that locks in 5. Gate 3 enforces this, because a test must pass on the original code. So we catch future regressions, but we can bless existing bugs. This is the "test oracle problem".

THE IDEA
A surviving mutant marks code whose behaviour nobody checks, so real bugs can hide there. The Prospector goes to those spots and judges the ORIGINAL code against something other than itself.

OUTSIDE JUDGES
1. Real bash 5 (extglob, globstar). macOS ships bash 3.2, so install and pin a newer one.
2. picomatch's own docs.
3. Hard rules: never hang, never crash.

JOB A: cross-examine accepted tests
- Take the pattern, input and expected answer from each accepted test, and ask bash.
- Agrees: "confirmed". Disagrees: "may lock in a bug", goes to Needs you. Can't be compared (e.g. it asserts regex source): "not checkable".
- Never auto-reject. Some differences from bash are deliberate.

JOB B: hunt real bugs
- For each blind spot, generate many patterns and inputs that reach it, and run them on unmodified code.
- Run each case in a child process with a hard timeout.
- Shrink every hit to the smallest failing input, then reproduce it on the latest picomatch release. Drop it if it doesn't reproduce.

RULES
- Verdicts come from code, not a model. A model may only suggest inputs.
- Pass patterns to bash as data, never build a shell command from them.
- Say "suspected bug" until a maintainer confirms it.
- Hangs and other security issues stay private: not in the public repo, PRs, logs, report or video.
- Tirion writes all the code. It runs as a named Omega agent, with resumable state like the others.

FIRST VERSION
Job A on night2's accepted tests, then Job B on lib/parse.js lines 48-330 only.

DONE WHEN
We can report: X confirmed, Y may lock in a bug, Z not checkable, N suspected bugs reproduced on the latest release. Report the real numbers, even if N is 0.

PITCH
"AI-written tests agree with your bugs. Mine get cross-examined."

# Orchestrator's check (Dec 23, 02:55, read-only)
- Rough text scan of the 83 tests accepted so far: 48 call isMatch, 18 of those use a slash, 7 pass options. About 25 of 83 use plain isMatch with no slash and no options, so bash can judge them directly. The rest mostly look at makeRe/parse output.
- Real disagreement already found: mutant 2a79bbe6's accepted test asserts !isMatch('*', '+(\*|\*\*)'). bash 3.2 says it matches. picomatch does this on purpose: README line 342, maxExtglobRecursion, risky repeated extglobs are treated as literal text.
- That protection lives around lib/parse.js 288-346, so Job B on lines 48-330 will mostly hit deliberate differences.
- bash [[ x/ya == +(**a) ]] matches because * crosses a slash there. Patterns with a slash need real files and filename expansion, not [[ ]].
- Smallest version: Job A only, a standalone read-only script. Run each accepted test with isMatch wrapped to record input, pattern and answer (no parsing of test source), then ask bash 5. Before flagging a disagreement, retry with maxExtglobRecursion: false; if that agrees with bash, label it "deliberate, documented".
- bash 5 is not installed. Docker is not installed.

# Decision (Aryaman, Dec 23, about 03:00)
- BUILD: Job A only, the smallest version above. A separate script built by Tirion, after night2 is checked and the fixes are merged, before the kill page. Cutoff 16:00.
- NOT NOW: Job B and the named Omega agent. The README can list them as next steps.
- Aryaman installs bash 5 by hand after the run (brew install bash).

# Proposed: two self-checks (A first in the order, B recommended to skip today)

## A. Crash at every save (recommended, right after the fixes)
Run a small practice crew once without crashes and count its saves (database, checkpoint, journal, log). Then for each save N: run again, SIGKILL at save N, restart, compare the end state with the crash-free run. Nothing lost, nothing done twice.
- What exists: SIGKILL tests at chosen moments in test/night.test.ts, test/real-crew.test.ts and test/gate6.test.ts. None covers every save.
- Gap found by reading, not reproduced: src/agents/gate6.ts:428-430 marks a mutant accepted, then writes the log line. A kill between them leaves it accepted with no log line, and a restart skips it because accepted is final. src/agents/fake.ts:152-153, src/agents/auditor.ts:339-340 and src/agents/hunter.ts:313-314 have the same order. night2 so far: 87 accepted in both database and log, 13 stuck in both.
- The gap is fixed (PR 30, `src/log/repair.ts`): a restarted crew writes the missing line once. The sweep would prove it.
- Claim only what it covers: "every save point in the practice crew". The practice crew does not call GitHub, SonarQube or Tirion. Use the counted number of saves, not 934.

## B. Mutant Night on its own Auditor (small version, only if time allows)
One Stryker scan of src/agents/auditor.ts against test/auditor.test.ts. Report the score, then Tirion writes tests for the worst holes in one normal PR.
- Not the full crew: the Hunter and gates are set up for picomatch, and it would merge into mutant-night by itself on submission day.
- Unknown: Stryker is not installed in this repo, and it has not been tried on our TypeScript run by node:test.
