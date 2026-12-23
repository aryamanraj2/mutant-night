# Mutant Night

### Judges: [open the project page](https://aryamanraj2.github.io/mutant-night/#judges). It tells the whole project in one minute.

Then [the morning report](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html), [the night's log](runs/night2/night-shift.log), and [pull the plug yourself](#pull-the-plug-yourself).

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=aryamanraj2_mutant-night&metric=alert_status)](https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=aryamanraj2_mutant-night&metric=coverage)](https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night)
[![CI](https://github.com/aryamanraj2/mutant-night/actions/workflows/ci.yml/badge.svg)](https://github.com/aryamanraj2/mutant-night/actions/workflows/ci.yml)

[![The morning report comes out of the notch of a Mac, next to the iPhone app](docs/images/morning.gif)](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html)

The tests of picomatch run 96.5% of the lines in `lib/parse.js`. We planted 2,023 small bugs in that file, one at a time, and 505 got past them. 474 of those 505 are on lines the tests already run, so a coverage report would not have shown them.

Mutant Night is a crew of AI agents that works overnight. It plants small bugs in a codebase, finds the ones the test suite misses, has Tirion write a test that catches each one, and keeps a test only after an independent Auditor and the SonarQube quality gate approve it. The agents only add tests. They never change production code.

## Judges, start here

| You score | Open this |
|---|---|
| Tirion and SonarQube | [SonarQube stopped us three times](#sonarqube-stopped-us-three-times), the [numbered prompts](docs/prompts/) Tirion built the crew from, and the gate on [`main`](https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night) |
| Omega | [The 6-hour log](runs/night2/night-shift.log): 23 kills, 23 lines that say `picked up again`, no test accepted twice. [What each agent does](#how-it-works) |
| The two together | Tirion writes every test, and a test is merged only after SonarQube passed that exact commit. A drill shows [SonarQube rejecting a test and Tirion fixing it](#sonarqube-rejects-a-test-a-drill). [168 merged in the 6-hour run](https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged+merged%3A2026-12-22T18%3A30%3A00Z..2026-12-23T00%3A31%3A00Z) |
| Would a team leave it running? | The crew only adds tests and never touches production code. The [report](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html) starts with what went wrong, and we [asked bash](#cross-examining-the-tests) whether the new tests are right |
| Pull the plug | [Three commands](#pull-the-plug-yourself), no keys and no accounts |

## The crew

![Seven agents: Saboteur, Hunter, Auditor, Coach and Reporter run on Omega. The Watchdog restarts them and Insomnia kills them](docs/images/crew.jpg)

```mermaid
flowchart LR
  subgraph crew["The crew, one Omega workflow"]
    S["<b>Saboteur</b><br/>plants the bugs"] --> H["<b>Hunter</b><br/>has Tirion write a test"]
    H --> A{"<b>Auditor</b><br/>six fixed checks"}
    A -- "sent back" --> C["<b>Coach</b><br/>says what the test missed"]
    C --> H
    A -- "accepted" --> R["<b>Reporter</b><br/>writes the morning report"]
  end
  A <-- "check 6" --> Q["SonarQube Cloud<br/>quality gate"]
  W["<b>Watchdog</b>"] -. "restarts the crew when it dies" .-> crew
  I["<b>Insomnia</b>"] -. "kills the crew on purpose" .-> crew
```

### One bug, from the real night

At 02:26 the Hunter started on line 434. The first test did not catch the bug, and the Auditor noticed.

```mermaid
sequenceDiagram
  participant H as Hunter (Tirion)
  participant A as Auditor
  participant C as Coach
  participant Q as SonarQube
  H->>A: 02:26 first test
  Note over A: The bug is in, and the test still passes
  A-->>C: 02:27 sent back at check 4
  C-->>H: 02:27 a tip for the next try
  H->>A: second test
  Note over A: This one fails with the bug and passes without it
  A->>Q: pull request 119
  Q-->>A: quality gate passed
  Note over A: 02:29 merged
```

See [pull request 119](https://github.com/aryamanraj2/picomatch/pull/119), or the same story in the [morning report](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html#sent-back).

| | |
|---|---|
| ![The Auditor's six checks. Check 4 stops the first test, because the bug is in and the test still passes](docs/images/six-checks.jpg) | ![The way of that one bug through the crew: about three minutes](docs/images/one-bug.jpg) |

### When the crew dies

```mermaid
sequenceDiagram
  participant I as Insomnia
  participant K as Crew
  participant D as Disk
  participant W as Watchdog
  K->>D: every step: SQLite, Omega checkpoint, tool journal, log
  I-xK: SIGKILL, in the middle of a job
  W->>K: starts the crew again
  D->>K: where it was
  Note over K: "picked up again", and no test is accepted twice
```

It happened 23 times that night, and the crew came back 23 times. The pictures on this page are from our demo video.

## Results of the 6-hour run

| | |
|---|---|
| Hours unattended | 6 (00:00 to 06:00 IST, Dec 23), on `lib/parse.js` of our picomatch fork |
| Tests accepted | 168, all merged into the fork, none twice |
| Rejected | 0. Sent back once: 1 (the Coach advised, the next try was accepted) |
| Stuck | 22 (the Hunter judged 20 of them equivalent, 2 were lost to permission stops) |
| Still open at the deadline | 315: 1 in progress, 314 never started |
| Insomnia kills | 23, each resumed |
| Mutation score of `lib/parse.js` | 75.0% before, 92.6% after (1518, then 1873 of 2023 mutants caught), [counted again after the night](#counted-again-after-the-night) |

Every accepted test passed the SonarQube quality gate on its own pull request before it was merged. See the [merged pull requests](https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged+merged%3A2026-12-22T18%3A30%3A00Z..2026-12-23T00%3A31%3A00Z). In this run SonarQube rejected no test. [What happens when it does](#sonarqube-rejects-a-test-a-drill) is a drill we ran afterwards.

The log, its hash chain and the morning report the crew wrote at 06:00 are in [`runs/night2/`](runs/night2/). [The new design of that report](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html) was made later from the same log. It also shows 17 seconds of our demo video. Check the log with `node bin/verify-log.ts runs/night2/events.jsonl`: 1628 events, head `29f7d4e97c23`. The watchdog pushed the same head to the branch [`runs/2026-12-22-night2`](https://github.com/aryamanraj2/mutant-night/tree/runs/2026-12-22-night2) during the night.

**Best catch.** Delete the line that handles `**/*.*`, and `isMatch('index.js', '**/*.*')` turns from `true` to `false`. All 1,998 original tests still pass. The crew's test fails. This one is on a line the old tests never ran, unlike 474 of the 505. Every command and its output: [`best-catch.txt`](runs/night2/best-catch.txt).

## Counted again after the night

The crew counts only the bugs it hunted: 1518 + 168 of 2023, or 83.3%. That is what the morning report says, as "at least". The next day we ran all 2,023 bugs against the new tests.

| The 505 bugs that got past the old tests | Night's result | Caught by the new tests |
|---|---|---|
| Caught | 168 | 168 |
| Need a person | 22 | 0 |
| Still open | 315 | 187 |

So the 168 tests catch 355 of the 505, and the score is 92.6%. The 22 that need a person still get past every test. The crew did not notice the 187 extra ones, because it does not check its queue again after a merge.

We also ran each of the 168 tests alone, on the clean code and against its own bug: each passes on the first and fails on the second. This turned up a fault in gate 4, which had tested 2 of the 168 against a slightly different bug, because it pasted a swapped `&&` or `||` without brackets. Both tests catch the real bug too, and [the gate is fixed](https://github.com/aryamanraj2/mutant-night/pull/38).

![355 of 505 lights are on: every bug, run again the next day against the new tests](docs/images/recount.jpg)

How we counted, and how to repeat it: [`recount.txt`](runs/night2/recount.txt).

## SonarQube stopped us three times

This happened while Tirion built the crew. The gate is the default Sonar way, and we never changed it. Each time Tirion got a prompt with SonarQube's finding, and we merged only when the gate passed.

| PR | What SonarQube found | Failed | Passed |
|---|---|---|---|
| [3](https://github.com/aryamanraj2/mutant-night/pull/3) | One bug: the run log sorted its keys without a compare function, and the hash chain depends on that order | `876a6ed` | `f20cb6d` ([prompt](docs/prompts/04b-sonar-sort-fix.md)) |
| [18](https://github.com/aryamanraj2/mutant-night/pull/18) | One vulnerability: the log anchor found `git` through the `PATH`. Tirion's first fix was not enough, and the gate failed again | `ff58770`, `9d919fa` | `b922a17` ([prompt](docs/prompts/19d-anchor-absolute-git.md)) |
| [35](https://github.com/aryamanraj2/mutant-night/pull/35) | Five vulnerabilities: the cross-examination took a program and file paths from its command line | `4770c50` | `6bbd689` ([prompt](docs/prompts/39c-no-paths-from-arguments.md)) |

## SonarQube rejects a test (a drill)

In the 6-hour run SonarQube rejected none of the crew's tests. We wanted to see what the crew does when it happens, so we staged it on Dec 23, after the run. **We planted the first test ourselves.** Everything after it is the real crew.

| Time | What happened |
|---|---|
| 18:40 | The [planted test](runs/drill/planted.txt) catches its bug and passes gates 1 to 5. But its test group is `async` and has an `await` before the second test, so Mocha can lose that test. |
| 18:40 | SonarQube fails the pull request with a reliability bug: [`javascript:S8785`, line 14](runs/drill/sonarqube-rejected.json). The Auditor sends the test back at gate 6. |
| 18:40 | The Coach reads the finding and gives the Hunter a tip. |
| 18:41 | Tirion writes [a new test](runs/drill/fixed.txt) without the async group. SonarQube passes it, and the Auditor accepts it. |

[Pull request 218](https://github.com/aryamanraj2/picomatch/pull/218) has both commits. The [log](runs/drill/night-shift.log) can be checked with `node bin/verify-log.ts runs/drill/events.jsonl`.

It took us three tries to plant a mistake that only SonarQube catches. The first was a time limit so long that Mocha ignores it: SonarQube passed it, because its rule for that only covers tests that use Chai. The second read a file, and gate 2 stopped it. GitHub had stopped starting scans on the fork that morning, so we ran Sonar's scanner on our Mac with the same settings as the fork's workflow. Nothing from the drill was merged.

## The morning report

[![The Mac app and the iPhone app show the same night](docs/images/mac-and-iphone.jpg)](https://aryamanraj2.github.io/mutant-night/runs/night2/morning-report-lights.html)

505 bugs got past the old tests, so the report is 505 lights, in the order of the file. White means caught, amber needs you, dark is still open. The night plays back in 16 seconds. When the crew dies, the lit ones become outlines, and then they come back as they were. Under it, what went wrong comes first.

The crew writes `night.json` at the end of every shift, and everything reads that one file, so the numbers cannot differ:

- **The page**, `morning-report.html`: one file, no network requests. It works without JavaScript, with Reduce Motion, with a keyboard and on a phone.
- **The Mac app**, [`apps/notch`](apps/notch): during a shift the notch shows the six newest lights and the count. When the crew dies they turn to outlines and the count becomes a timer; it looks at the crew process itself, so a kill by hand shows too. In the morning, once somebody is at the Mac, the lights pour out of the notch, once per shift. Click a light to open its pull request.
- **The iPhone app**, [`apps/phone`](apps/phone): the same lights out of the Dynamic Island, and the finished night on the Lock Screen. It reads the report from a small server on your Mac when you open it. It does not sync overnight.

```sh
apps/notch/build.sh && NIGHT_RUNS_DIR=$PWD/runs/night2 "apps/notch/build/Mutant Night.app/Contents/MacOS/Notch"   # Mac with Xcode
NIGHT_RUNS_DIR=runs/night2 node bin/serve.ts     # then run apps/phone/MutantNight.xcodeproj in a simulator
```

## Cross-examining the tests

The Hunter treats the original code as correct. So if the code has a bug, a test can lock it in.

`bin/cross-examine.ts` runs the accepted tests again and records every `isMatch` question and answer. Then it asks bash 5 the same question. Bash shares no code with picomatch. No model is involved, and no test is rejected because of the result.

On the 168 accepted tests of the 6-hour run, it recorded 176 `isMatch` calls. Each test counts once:

| Result | Tests | Meaning |
|---|---|---|
| Confirmed | 34 | Bash gave the same answer to every question it could be asked |
| Differs by a known rule | 12 | Bash disagreed, and one of the two rules below explains it |
| May lock in a bug | 0 | Bash disagreed, and neither rule explains it |
| Not checkable | 122 | Bash could not be asked anything |

The two known rules:

- picomatch reads some risky repeated extglobs, such as `+(a|aa)`, as plain text (option `maxExtglobRecursion`). Bash still reads them as patterns.
- In picomatch, a path that is the same text as the pattern always matches. Bash does not have this rule.

Most tests cannot be checked. 72 of them never call `isMatch`; they mostly look at picomatch's parser or regex output. The others use patterns, inputs or options that bash does not have in the same form.

The check covers only the answers bash could be asked about. Where bash agrees, that does not show that the rest is right.

To repeat it, you need a checkout of [`aryamanraj2/picomatch`](https://github.com/aryamanraj2/picomatch) that has the merged tests, with its dependencies installed, and bash 5:

```sh
TARGET_DIR=<absolute path to the picomatch checkout> NIGHT_RUNS_DIR=runs/night2 node bin/cross-examine.ts
```

The command takes no arguments. It uses the first bash 5 it finds in the usual places: `/opt/homebrew/bin/bash`, `/usr/local/bin/bash`, `/usr/bin/bash` and `/bin/bash`.

The full output, including each difference, is in [`runs/night2/cross-examination.txt`](runs/night2/cross-examination.txt).

## How it works

The Saboteur finds the bugs the tests miss. The Hunter gets a test written for each one. The Auditor accepts that test, rejects it, or sends it back to the Hunter; with `COACH=1` the Coach adds advice on the way back. The Reporter writes up the night. A watchdog restarts the crew when it dies, and Insomnia kills it on purpose to prove that it resumes.

A bug can only move along these arrows. Every arrow is one SQLite transaction, and any other move throws.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> survived: the old tests miss it
  survived --> hunting
  hunting --> auditing: test written
  auditing --> hunting: sent back
  auditing --> accepted: all six checks
  auditing --> rejected
  hunting --> stuck: needs a person
  accepted --> [*]
```

- **Saboteur** (`src/agents/saboteur.ts`): runs StrykerJS on one target file and stores each surviving mutant in SQLite with a stable key. It reuses a cached report.
- **Hunter** (`src/agents/hunter.ts`, `src/agents/tirion-runner.ts`, `bin/tirion-worker.ts`): runs Tirion headless (`tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask`) under an Omega `SubagentSupervisor`, one git worktree per mutant. It retries with backoff, kills an orphaned Tirion on restart, and marks a mutant stuck after 3 failed attempts, or when Tirion answers that the mutant is equivalent (no test can tell the difference). It gets a rejected test back with the reason, at most `HUNT_MAX_SEND_BACKS` times (default 2).
- **Auditor** (`src/agents/auditor.ts`, `src/agents/gate6.ts`): deterministic, no model. A test must pass all six gates:
  1. The diff touches only test files.
  2. No cheating patterns: `.skip`, `.only`, `xit`, removed assertions, lint or coverage ignore comments, changes to config or `package.json`. The list also names tests that read files or start processes, and gates 1 and 2 are checked again right before the commit.
  3. The new test passes on the original code.
  4. With the mutant applied, the tests fail.
  5. The full suite still passes.
  6. The Auditor opens a PR on the fork and waits for the SonarQube Cloud quality gate on that PR's own analysis (read from the SonarCloud web API).

  A failed gate, including failed SonarQube conditions and issues, sends the test back while a try is left. A SonarQube timeout rejects. With `AUTO_MERGE=1` each test must be in its own new file, and the Auditor squash-merges the pull request into the fork's base branch once SonarQube passed that exact commit. A pull request that conflicts with the base branch is rejected; if the merge itself fails, the test is still accepted and the pull request is not merged by the crew. It never merges or opens anything upstream.
- **Coach** (`src/agents/coach.ts`, `src/agents/lessons.ts`): on with `COACH=1`. An Omega agent whose model is Tirion. It turns a rejection into short advice for the next try, and reads lessons from finished mutants of the same run that were sent back, kept in Omega's `SqliteMemoryStore`. It is advice only: it cannot change a verdict, and if it fails the Hunter gets the raw reason.
- **Reporter** (`src/report/*`, `bin/report.ts`): morning report in HTML, `night.json` with the same numbers for the apps, a terminal summary and an optional Discord message. An Omega agent writes the summary. A summary built from the numbers is the fallback.
- **Workflow** (`src/workflow/night.ts`, `src/workflow/roles.ts`): Omega `defineWorkflow` and `AgentWorkflowRunner`, named Omega agents per stage with explicit tools and handoffs, atomic checkpoint files, and a durable tool journal so a resumed run can skip tool steps that already finished. The send-back is a bounded loop edge in the workflow.
- **Store** (`src/store/db.ts`): `node:sqlite`. The lifecycle is `survived -> hunting -> auditing -> accepted | rejected`, with `auditing -> hunting` for a send-back, and `hunting -> stuck`. Every transition is one transaction, and illegal transitions throw.
- **Watchdog and Insomnia** (`bin/watchdog.ts`, `src/chaos/insomnia.ts`): the watchdog restarts the crew after a crash or a kill. With `CHAOS=1`, Insomnia SIGKILLs the crew at random times (by default every 5 to 25 minutes). `NIGHT_HOURS` sets the deadline.
- **Run log and anchor** (`src/log/runlog.ts`, `bin/verify-log.ts`, `src/log/anchor.ts`): a human-readable log plus hash-chained JSONL. `verify-log` detects an edited line, but not lines cut off the end. With `ANCHOR_MINUTES`, the watchdog pushes the head hash to a `runs/<date>-<dir>` branch; comparing with that hash detects a cut-off end too, and a later rewrite of the log would not match it.

## Run it

You need:

- Node 22.18 or newer
- `gh`, logged in
- Tirion, installed and signed in
- A fork of the target with StrykerJS 8 configured and a JSON report, cloned locally with its dependencies installed
- A SonarQube Cloud project for that fork

Install:

```sh
npm ci
```

### Pull the plug yourself

This needs no keys, no accounts and, after `npm ci`, no network. The practice crew hunts made-up bugs, so its report is labelled as practice.

```sh
git clone https://github.com/aryamanraj2/mutant-night && cd mutant-night && npm ci
export NIGHT_RUNS_DIR=/tmp/mutant-night-plug
FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20
```

While it works, do either of these, as often as you like:

- **Kill the crew** from another terminal: `pkill -9 -f 'bin/night-shift.ts --seed-fake 20'`. The watchdog brings it back after 5 seconds.
- **Close the terminal window.** That stops the watchdog and the crew. Open a new one in the same folder and run the last two lines again.

Each time, the log says where the crew picked up. When all 20 are done, open `/tmp/mutant-night-plug/morning-report.html`: 20 lights, your kills on the timeline, and no test accepted twice. `node bin/verify-log.ts /tmp/mutant-night-plug/events.jsonl` checks the log. Use an empty directory for each try.

### Let Insomnia pull it

```sh
NIGHT_RUNS_DIR=/tmp/mutant-night-demo FAKE_STEP_MS=500 CHAOS=1 CHAOS_MIN_MINUTES=0.05 CHAOS_MAX_MINUTES=0.1 \
  node bin/watchdog.ts --seed-fake 20
```

This takes 20 made-up mutants through the workflow, with no Tirion, GitHub or SonarQube. Insomnia kills the crew every few seconds, the watchdog restarts it, and the log shows where each restart picked up. It ends with a morning report. Leave `OMEGA_MODEL` and `DISCORD_WEBHOOK_URL` unset to stay offline. Use an empty directory for each demo.

### Real night

Copy `.env.example` to `.env`, fill it in, and load it into your shell (quote values that contain spaces):

```sh
cp .env.example .env
set -a; . ./.env; set +a
```

A real run needs `TARGET_DIR` (absolute path to the fork), `TARGET_REPO` (`owner/name`), `TARGET_FILE`, `TARGET_TEST_COMMAND`, `TARGET_BASE_BRANCH`, `TARGET_SONAR_PROJECT_KEY` and `SONAR_TOKEN`. Then:

```sh
TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 ANCHOR_MINUTES=15 AUTO_MERGE=1 COACH=1 node bin/watchdog.ts --real
```

### Report and verify

The watchdog writes the report when the night ends. To build it again, or to check the log:

```sh
node bin/report.ts
node bin/verify-log.ts <runs dir>/events.jsonl
```

The runs directory is `runs/` unless `NIGHT_RUNS_DIR` says otherwise. The full checklist to go through before a run is in [docs/RUN-CHECKLIST.md](docs/RUN-CHECKLIST.md).

## AI tools used

- **[Tirion](https://www.tirioncode.com/)** is the main build tool. Tirion wrote the crew and its tests from numbered prompts in [`docs/prompts/`](docs/prompts/): Saboteur, Hunter, Auditor, Coach, workflow, store, log, watchdog, Insomnia and the first morning report. The interactive builds used the SonarQube MCP server; headless builds were checked on the pull request instead. Models: Gemini until Dec 19, then Claude (Tirion's `claude-plan` profile).
- **Tirion is also the Hunter at run time**: the crew calls Tirion headless to write each test. Its profile and model come from `TIRION_PROVIDER_PROFILE` and `TIRION_BASE_MODEL`. The test runs on Dec 21 and 22 used the `chatgpt` profile; Sonnet 5.6 on the `claude-plan` profile replaced it after doing better on the same mutants (6 of 6 against 2 of 6). The 6-hour run used Sonnet 5.6.
- **Claude Code** is the orchestrator and reviewer: it plans the tasks, writes the Tirion prompts, verifies each result (diff, typecheck, tests, coverage, CI, SonarCloud gate) and commits verified work. Its rules are in [CLAUDE.md](CLAUDE.md). On the last day it also wrote one part itself: the lights morning report (`src/report/night.ts`, `lights.ts`, `panel.ts`, `panel-client.ts`, `html.ts`, `words.ts`, `live.ts`, `bin/feed.ts`, `bin/serve.ts`) and the Mac and iPhone apps in `apps/`. Building those needed a real screen and a simulator, which headless Tirion does not have. Tirion also built the first [project page](https://aryamanraj2.github.io/mutant-night/) (`bin/site.ts`, [prompt 41](docs/prompts/41-site.md)); Claude Code redesigned it (`src/site/`). The look of the lights was planned with Claude. It also edited the demo video, which is where the pictures and the short film on this page and in the published report come from.
- **[Omega](https://github.com/future-agi/omega)** (the code imports `@future-agi/omega-core` 1.4.0; `omega-sdk` and `omega-memory` are installed but not imported) runs the workflow, checkpoints, tool journal, the named agents, the Coach's memory and the Tirion supervisor. The Reporter's summary call can use a model through Omega (`OMEGA_MODEL`), with a numbers-only fallback.
- **SonarQube Cloud** gates every PR to this repo (quality gate "Sonar way", never changed) and gates every test the crew proposes on the fork (gate 6).

## Quality

- [SonarQube Cloud project](https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night)
- [CI workflow](.github/workflows/ci.yml): typecheck, tests with coverage, crash sweep, SonarQube Cloud scan

The quality gate is the default Sonar way and was never edited, and coverage on new code stays at or above 80%.

SonarQube scans `src` and `bin`. It does not scan the Swift code in `apps/`. That has its own tests: `swift test` in `apps/Lights` holds the Swift drawing maths to the answers of the TypeScript original on the real night.

`npm run crash-sweep` checks that the crew resumes. It counts every save the practice crew makes (SQLite commits, checkpoints, both logs). Then, for each save, it starts a new crew, SIGKILLs it right there, restarts it and compares the end state with a run without crashes. With 4 practice mutants that is 211 saves, and every restart ended in the same state. It runs in CI on every pull request. It covers the practice crew only, so not Tirion, GitHub or SonarQube.

## Repo layout

```
apps/           the Mac notch app, the iPhone app and the Swift they share
bin/            command line entry points: crew, watchdog, report, log check
src/agents/     Saboteur, Hunter, Auditor, Coach, fake agents
src/chaos/      Insomnia
src/cross/      cross-examination of accepted tests with bash
src/git/        one worktree per mutant
src/log/        hash-chained run log and anchor
src/report/     morning report, terminal summary, Discord
src/site/       the project page, index.html
src/store/      SQLite mutant store
src/workflow/   Omega workflow and agent roles
test/           node:test tests and fixtures
docs/           plan, setup, run checklist, prompts
runs/           logs and reports of real runs
```

## Next steps

The crew could test the rest of its queue again after each merge, and skip bugs that a new test already catches. In the 6-hour run that would have shown 187 more bugs as caught.

A Prospector would look for bugs that already exist in the code where mutants survive. It adds something to the cross-examination: it would look for bugs in the original code itself, not only at the answers in the accepted tests. Something other than the code itself would have to judge what it finds. The Prospector is not built.

## Team and license

Built for Night Shift by WeMakeDevs x Sonar x Future AGI.

MIT, see [LICENSE](LICENSE).
