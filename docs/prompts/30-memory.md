# Task 30: The Coach remembers what worked

Context: The Coach (task 29) advises the Hunter after a rejection, but starts from nothing each time. Now it gets lessons from mutants that already finished in this run: what the Auditor rejected, and which test was accepted in the end. They live in Omega's `SqliteMemoryStore`. Memory only feeds the Coach's input: it never touches the store, a gate or a verdict, and when it fails the Coach works without it. It is active whenever `COACH=1`; there is no new setting.

Facts checked by hand on omega-core 1.4.0:
- `SqliteMemoryStore` is exported from `@future-agi/omega-core`; `await SqliteMemoryStore.open(path)`, `put`, `list("agent")`, `search({ text, scopes: ["agent"], agentId, limit })`, `close()`. A put and a few searches take under 10 ms.
- `put` ignores a caller's `id` and makes its own, so putting the same lesson twice stores two records. Only our own check of `metadata.key` prevents that.
- `search` returns `{ record, score }` items, best first. It returns weak matches too.
- Do not use the agent's `memory` policy (automatic recall). It adds a contract to the prompt that tells the model to answer "no information available" when memories do not hold the answer, which breaks an advisor.

Build:
1. `src/agents/lessons.ts` (new):
   - `lessonText(m: Mutant, rejections: string[], acceptedDiff: string): string`, a pure function. One lesson, at most 1200 characters: mutator, file and line, replacement; each rejection's first line (at most 200 characters each, at most 5); and the end: for `accepted`, the accepted test's added lines from the diff (at most 600 characters); for `rejected` and `stuck`, that no test was accepted.
   - `rememberFinished(deps: LessonDeps): Promise<number>`: for every mutant in the store that is `accepted`, `rejected` or `stuck` and was sent back at least once, and that has no record with its `metadata.key` yet, puts one record: `scope: "agent"`, `agentId: "coach"`, `importance: 0.8`, `tags: ["lesson", <mutatorName>]`, `metadata: { key, status }`. After each put it logs `coach.lesson` (agent `coach`, message `mutant <key8>: lesson saved (<status>)`, data `{ key, status }`). Returns how many it saved. It is called before each recall, so a crew killed at any point catches up by itself and no extra workflow step is needed.
   - `recallLessons(deps: LessonDeps, m: Mutant): Promise<string[]>`: calls `rememberFinished`, then searches with the mutator name, the file and the replacement, limit 3, leaves out the mutant's own key, and returns the record texts.
   - `LessonDeps`: `{ store: Store; log: RunLog; dbPath: string; acceptedDiff(m: Mutant): Promise<string> }`. The memory store is opened for one call and always closed in a `finally`, so nothing is left open.
2. `src/agents/coach.ts`: `coachInput` gets an optional last argument `lessons: string[] = []`. When there are any, add a section between its own marker lines (`----- BEGIN LESSONS -----`, `----- END LESSONS -----`), introduced as notes from other mutants of this run that may not apply. Without lessons the text is exactly as before. Add one sentence to the agent's instructions: use a lesson only when it fits this mutant.
3. `src/agents/real.ts`: the coach member's `input` recalls lessons from `<runsDir>/lessons.db` and passes them on. `acceptedDiff` is `git diff <commit> refs/heads/<branchFor(key)>` through the `git` helper in the target repository. If anything in the recall throws, log `coach.lessons_skipped` (agent `coach`, data `{ key, reason }`) and go on without lessons: a memory failure must not cost the Coach its input.
4. `src/agents/fake.ts`: the fake Coach recalls and saves lessons the same way in `<runsDir>/lessons.db`, with a fixed accepted diff, so the crash and chaos tests cover it. If the fake agents need the runs directory, add an optional `runsDir` to `FakeOptions`, passed from `bin/night-shift.ts`; without it the fake Coach works without memory.
5. `src/report/data.ts` and `src/report/terminal.ts`: `night.lessons`, the count of `coach.lesson` events, and one line `Lessons the Coach saved: <n>`. Leave the HTML and Discord reports as they are.
6. Tests: `test/lessons.test.ts` (new) and the existing test files of the other modules.
   - `lessonText` for each end state, with truncation and a rejection of several lines.
   - `rememberFinished` saves one lesson per finished, sent-back mutant; a second call saves none; a mutant accepted at the first try, one still in work and a killed one give none; a new process on the same file still saves none twice.
   - `recallLessons` returns the lesson of a mutant with the same mutator first, never the mutant's own, at most 3, and an empty list on an empty store.
   - `coachInput` with and without lessons. The real `input`: a second mutant's input holds the first one's lesson; a broken `lessons.db` (a text file) logs `coach.lessons_skipped` and still gives the full input without lessons.
   - a crash test with real child processes, in the style of the Coach crash tests in `test/night.test.ts`: two mutants that are both sent back, SIGKILL right after the first lesson is stored and before its log line. After a restart both are accepted once, the lessons file holds exactly one record per key, and the log verifies.
   - the watchdog chaos test with `FAKE_COACH=1` also checks that no key has two records in `lessons.db`.
   - report count and terminal line.

Interfaces you must match: `Store` (`all`, `history`, `sendBacks`), `coachInput`, `UnitAgents.coach`, `openRunLog`, `branchFor`, `git` as they are.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env.
- Keep the SonarQube checks passing. The SonarQube MCP tools are not available in this session; do not look for them and do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15).
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Change only the files named above, `bin/night-shift.ts`, and their test files and fixtures. No new dependencies. Never open .env or .env.example. Never run the real `tirion` or `gh`. Work only inside this worktree; node_modules is inside it. Never use pkill or killall: stop only processes your tests started, by pid.

Done when:
- All tests pass, and the crash test passes 3 times in a row.
- With `COACH` and `FAKE_COACH` unset, nothing changes and no `lessons.db` is created.

Verify (run each as its own plain command, no command substitution, no pipes or redirects, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: the Coach learns from the mutants that already finished

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
