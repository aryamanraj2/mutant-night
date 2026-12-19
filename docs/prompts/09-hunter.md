# Task 09: Hunter, Tirion headless writes a test that kills one survived mutant

Context: merged on main: store (`src/store/db.ts`, mutants now carry `endLine`/`endColumn`), run log, crash-safe workflow with fakes, watchdog, Saboteur (`src/agents/saboteur.ts`), and git worktrees per mutant (`src/git/worktree.ts`). This task builds the real Hunter from docs/Idea.md section 5 ("The agents", "Crash safety" point 3) and section 6 ("Calling Tirion from Omega", "Retries"). It is not wired into the workflow yet (task 12 does that).

Work on a new branch from the checkout you were opened in: `git checkout main && git pull && git checkout -b feat/hunter` (creating the branch is allowed; commits are not).

## Step 0: learn Tirion's real headless output (do this first)
Run once and paste the output in your report:
```
tirion --prompt "Reply with the single word ok." --format result-json --timeout 120 --prompt-permission-mode fail-on-ask
echo "exit=$?"
```
Build the result parser on the field names you actually see (Idea.md expects `final_text`, `outcome`, `session_id`, `usage`). Also read `tirion --help` for `--session-id`, `--resume-existing`, `--cd`, `--access`, `--build-provider-profile`, `--timeout`.

## Build

### 1. `src/agents/hunter.ts`
```ts
import type { Mutant, Store } from "../store/db.ts";
import type { RunLog } from "../log/runlog.ts";

export interface HunterDeps {
  store: Store;
  log: RunLog;
  repoDir: string;            // target fork checkout
  worktreesDir: string;       // e.g. <NIGHT_RUNS_DIR>/worktrees
  tirion: string[];           // command prefix, default ["tirion"]; tests pass [process.execPath, <fake-tirion.ts>]
  testCommand: string;        // the target's test command, put into the prompt, e.g. "npx mocha --reporter dot"
  timeoutSec: number;         // per Tirion run, default 600
  maxAttempts: number;        // default 3
  backoff: { baseMs: number; capMs: number; maxRetries: number };  // default 30_000, 900_000, 8
  providerProfile?: string;   // passed as --build-provider-profile when set (overnight Bedrock)
  sleep?: (ms: number) => Promise<void>;   // test hook, default node:timers/promises setTimeout
}

export type HuntOutcome =
  | { kind: "auditing"; sessionId: string }
  | { kind: "stuck"; reason: string };

/** "mn-" + first 12 chars of key + "-a" + attempt. Deterministic, so a crash retry finds the same session. */
export function sessionIdFor(key: string, attempt: number): string;

/** The task text for Tirion. Pure function. */
export function buildHuntPrompt(m: Mutant, source: string, testCommand: string): string;

/** Classify one finished Tirion run. Pure function. */
export function classify(exitCode: number | null, stdout: string, stderr: string):
  | { kind: "ok"; finalText: string; sessionId: string | null }
  | { kind: "transient" }        // exit 75, or exit 1 whose output mentions a rate limit / 429 / overloaded
  | { kind: "failed"; reason: string }   // any other exit, unparsable output, timeout
  | { kind: "bad-flags" };        // exit 2: a bug in our call, never retried

export async function hunt(deps: HunterDeps, key: string): Promise<HuntOutcome>;
```

`buildHuntPrompt` must include: file path; the mutant (mutator, start line:column to end line:column, replacement); the original source lines from 3 before the start line to 3 after the end line, with line numbers; and these rules for Tirion, in plain words: write a test that passes on the current code and would fail if that code range were replaced by the replacement; add or change files only under the target's test directory; never change source files, package.json, lockfiles, Stryker, mocha or coverage config; never use `.skip`, `.only`, `xit`, or comments that disable linters or coverage; run `<testCommand>` and make sure every test passes; if the mutant is equivalent (no test can tell the difference), change nothing and start the answer with `EQUIVALENT:` and one sentence why.

`hunt` order of operations (crash safety: write status before each side effect):
1. `m = store.get(key)`. If missing, throw. If status is `auditing`, return `{ kind: "auditing", sessionId: m.tirionSessionId ?? sessionIdFor(key, m.attempts) }`. If status is terminal, return `{ kind: "stuck", reason: m.reason ?? m.status }` without side effects. Only `survived` and `hunting` proceed.
2. If `survived`: `store.transition(key, "hunting")`. Then if `m.attempts === 0` (fresh, or crashed between the transition and the bump): `attempt = store.bumpAttempts(key)`; else `attempt = m.attempts` (a crash during this attempt: resume it).
3. Loop: if `attempt > maxAttempts`, transition to `stuck` with reason `Tirion failed <maxAttempts> times: <last reason>`, log `hunt.stuck`, return stuck.
   - `wt = await ensureWorktree(repoDir, worktreesDir, key, m.commit, fresh)`; `fresh` is false on the first pass (a resumed attempt keeps its work) and true after a failed attempt.
   - Read `<wt.dir>/<m.file>`, build the prompt, log `hunt.attempt` (`mutant <key 8>: Tirion attempt <n>`).
   - Run `[...tirion, "--prompt", text, "--cd", wt.dir, "--format", "result-json", "--prompt-permission-mode", "fail-on-ask", "--timeout", String(timeoutSec), "--session-id", sessionIdFor(key, attempt), "--resume-existing"]` plus `--build-provider-profile <p>` when set, via `execFile` (argument array, no shell), `maxBuffer` large, a Node-side timeout of `timeoutSec + 60` s. Choose the `--access` value from what you saw in step 0 so Tirion can edit files and run the test command without an Ask; say which and why in your report.
   - `classify`:
     - `bad-flags`: throw (a bug, the crew restarts and a human sees it).
     - `transient`: log `hunt.retry`, `await sleep(min(baseMs * 2^k, capMs))`, run again with the same session id; after `backoff.maxRetries` transient results in a row, throw `Error("Tirion unavailable after <n> retries")`. Transient results never count as attempts.
     - `ok` with final text starting with `EQUIVALENT:` (after trimming): transition `stuck` with reason `equivalent: <rest of the line>`, log `hunt.stuck`, return stuck.
     - `ok` and `changedFiles(wt)` is non-empty: transition `auditing` with patch `{ tirionSessionId: <session id from the result, else sessionIdFor(key, attempt)> }`, log `hunt.done` (`mutant <key 8>: Tirion wrote <n> file(s) in <duration>`, data `{ key, attempt, files }`), return auditing.
     - `ok` with no changes, or `failed`: remember the reason, `attempt = store.bumpAttempts(key)`, `fresh = true`, loop.

### 2. `test/fixtures/fake-tirion.ts`
Parses the flags above. Behaviour from env `FAKE_TIRION_MODE`:
- `write` (default): writes `test/killer.test.js` inside `--cd`, prints a result-json object with the real field names from step 0, exit 0.
- `equivalent`: prints a result whose final text is `EQUIVALENT: the replacement is unreachable`, exit 0.
- `nothing`: prints an ok result, changes nothing.
- `fail`: stderr message, exit 1.
- `ratelimit-then-write`: the first call (track with a counter file named by env `FAKE_TIRION_STATE`) prints `429 rate limit` on stderr and exits 1; later calls behave like `write`.
- `exit75-then-write`: same, with exit 75.
- `badflags`: exit 2.
It also appends its argv as one JSON line to `FAKE_TIRION_STATE + ".args"` so tests can assert the flags (session id, `--resume-existing`, `--cd`).

### 3. `test/hunter.test.ts`
Use a temp git repo (as in `test/worktree.test.ts`, git identity via env) with `src/a.js` and a `test/` dir, a temp store and run log, and a mutant enqueued with `endLine`/`endColumn` and taken to `survived`. Pass `sleep: async () => {}`. Cover:
- `sessionIdFor`, `buildHuntPrompt` (contains file, positions, replacement, numbered source lines, the EQUIVALENT rule, the test command), each `classify` branch.
- `write`: ends `auditing`, session id stored, `hunt.done` logged once, flags include `--session-id mn-…-a1 --resume-existing --cd <worktree>`.
- `equivalent`: ends `stuck` with reason starting `equivalent:`.
- `nothing` and `fail`: three attempts then `stuck`, attempts ends at exactly `maxAttempts + 1`, worktree reset between attempts (a file left by attempt 1 is gone in attempt 2).
- `ratelimit-then-write` and `exit75-then-write`: one `hunt.retry`, then `auditing`, attempts still 1.
- transient forever: throws after `maxRetries`, status still `hunting`.
- `badflags`: throws, status still `hunting`.
- crash resume: a mutant already `hunting` with attempts 1 reuses session `…-a1` and does not reset the worktree; a mutant `hunting` with attempts 0 gets bumped to 1.
- `auditing` and terminal inputs return without calling the fake (no args line written).

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function (split `hunt` into small helpers), functions nested no more than 4 levels deep (move test helpers to top level), child processes only through execFile with an argument array.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Create only: `src/agents/hunter.ts`, `test/fixtures/fake-tirion.ts`, `test/hunter.test.ts`. No new npm dependencies. Do not change the store, worktree module, workflow or `.env.example`. If you believe one needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/hunter.ts` at 85% lines or more.
- `git status --short` shows only the three files above.

## Verify (run these and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck
- npm test 2>&1 | tail -12
- npm run coverage 2>&1 | tail -20
- for i in 1 2 3; do node --test test/hunter.test.ts 2>&1 | grep -E "^# (pass|fail)"; done

Commit message (the orchestrator uses it; do not commit yourself): feat: hunter drives Tirion headless to kill one mutant

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the step 0 output and the full output of the verify commands, (4) the `--access` value you chose and why, (5) the SonarQube smells you avoided or could not check, (6) anything you were unsure about.
