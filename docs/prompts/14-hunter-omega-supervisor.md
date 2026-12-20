# Task 14: The Hunter runs Tirion as an Omega subagent, and kills an orphaned Tirion

Context: on main, the Hunter (`src/agents/hunter.ts`) starts Tirion with plain `execFile` in `runTirion`. That has two problems:
- Idea.md section 6 says to run Tirion under Omega's subagent supervisor (cookbook recipe `52-supervise-cli-subagents`, https://github.com/future-agi/omega/tree/main/examples/cookbook/52-supervise-cli-subagents). The Omega judges score the agents running on Omega.
- **Known gap:** when the crew is SIGKILLed during a hunt, the Tirion child keeps running and editing the worktree, while the restarted crew resumes the same Tirion session in the same worktree.

This task swaps only the process layer under `runTirion`. Prompt building, classification, retries, backoff, session ids and the store transitions stay exactly as they are.

Work in the worktree you were opened in (`~/mn-hunt14`), on branch `feat/hunter-omega`. Do not switch branches. Run `npm ci` once before anything else.

Read first: `node_modules/@future-agi/omega-core/dist/subagents.d.ts` (`SubagentSupervisor`, `CommandSubagentRunner`, `FileSubagentSessionStore`, `createShellSubagentProfile`, `SubagentRunInput`, `SubagentRunResult`, `sweepStaleSessions`) and `node_modules/@future-agi/omega-core/dist/sandbox.d.ts` (`LocalSandbox`). Import everything from `@future-agi/omega-core`.

## Build

### 1. `bin/tirion-worker.ts` (new)
The command the Omega profile runs. It reads one JSON object from stdin: `{ "argv": string[], "pidFile": string }`.
- Spawn `argv[0]` with `argv.slice(1)` (argument array, no shell), `detached: true`, stdout and stderr piped through to its own stdout and stderr.
- Right after the spawn, write the child's pid to `pidFile` atomically (tmp file, then rename).
- On SIGTERM or SIGINT, send SIGTERM to the child's process group (`process.kill(-pid, "SIGTERM")`).
- When the child exits, remove `pidFile` and exit with the child's exit code, or `128 + signal number` if a signal killed it.
- A bad stdin (not JSON, empty `argv`) exits 2 with a one-line message on stderr.

### 2. `src/agents/tirion-runner.ts` (new)
```ts
export interface TirionRun { exitCode: number | null; stdout: string; stderr: string }
export interface TirionRunner {
  run(input: { argv: string[]; cwd: string; timeoutMs: number }): Promise<TirionRun>;
  /** Kills a Tirion left running by a previous crew process (pidFile names a live process group). Returns its pid, or undefined. */
  killOrphan(): Promise<number | undefined>;
  dispose(): void;
}
export function createTirionRunner(opts: { runsDir: string; workerCommand?: string[] }): TirionRunner;
```
- One `SubagentSupervisor` with `new CommandSubagentRunner()` and `new FileSubagentSessionStore(<runsDir>/subagents.json)`. At creation, call `sweepStaleSessions()` once; sessions of a dead crew are marked failed there.
- The profile comes from `createShellSubagentProfile({ id: "tirion", name: "Tirion", command: <worker command> })`. The worker command defaults to `[process.execPath, <abs path of bin/tirion-worker.ts>]`. The task goes to the worker on `stdin` as `{ argv, pidFile: <runsDir>/tirion.pid }`.
- `run` calls `supervisor.start({ ..., cwd, timeoutMs, sandbox })`, then `supervisor.wait(id)`, and maps the record's `result` to `TirionRun`:
  - `exitCode` is the result's exit code. It is `null` when the run timed out or was cancelled, and `stderr` then says `killed after the timeout` or `cancelled`.
  - `stdout` and `stderr` must be the full output, not a preview, because the Hunter parses Tirion's result JSON from stdout. Check the types for how to get full output.
  - A record with no `result` gives `exitCode: null` and the record's `error` as `stderr`.
- `sandbox`: a `LocalSandbox` rooted at `cwd`. Tirion must be able to write the worktree and its own state under the home directory (`~/.tirion`), so pick the `LocalSandbox` policy that does not confine writes. If `LocalSandbox` cannot run a command without write confinement, stop and say so in your report instead of working around it.
- `killOrphan`:
  1. Read `<runsDir>/tirion.pid`. If the process is alive (`process.kill(pid, 0)`), send SIGKILL to its group (`process.kill(-pid, "SIGKILL")`).
  2. Poll every 50 ms, for up to 5 s, until it is gone.
  3. Remove the pidfile and return the pid.
  4. A missing pidfile, or a dead pid, removes any stale file and returns `undefined`.

### 3. `src/agents/hunter.ts`
- `HunterDeps` gets `runner: TirionRunner`. `runTirion` becomes `deps.runner.run({ argv: [...deps.tirion, ...args], cwd: <worktree dir>, timeoutMs: (deps.timeoutSec + NODE_TIMEOUT_GRACE_SEC) * 1000 })`. Nothing else in the classification path changes, and `execFile` is no longer imported.
- At the start of `hunt()`, before any worktree change, call `deps.runner.killOrphan()`. Then call it again after every Tirion run that ended with `exitCode` null, because a timed-out worker may have been killed before it could forward the signal. When it returns a pid, log `hunt.orphan_killed` (`mutant <key 8>: killed a Tirion left running by an earlier crew (pid <n>)`, data `{ key, pid }`).

### 4. `src/agents/real.ts`
`RealConfig` gets `runsDir: string`, set from the `runsDir` argument `realConfigFromEnv` already receives. Do not derive it from `worktreesDir`, because `NIGHT_WORKTREES_DIR` can move that. `realAgents` creates one `createTirionRunner({ runsDir: config.runsDir })` and puts it in the Hunter deps. No env var changes.

### 5. Tests
- `test/tirion-runner.test.ts` (new):
  - `run` with the existing `test/fixtures/fake-tirion.ts`: exit code, full stdout (a payload over 64 KB comes back whole) and stderr.
  - A timeout: `exitCode` is null and no process is left running. Check with the pid the worker wrote.
  - `killOrphan`: start the worker by hand with a long-sleeping child (spawn it detached, then `unref`), wait for the pidfile, call `killOrphan`, and assert that the pid is returned, the process is gone and the pidfile is removed.
  - `killOrphan` with no pidfile, and with a stale pid, returns undefined.
  - `sweepStaleSessions`: a `subagents.json` left with a running session by a dead supervisor ends up `failed` after `createTirionRunner`.
  - Bad worker stdin exits 2.
- `test/hunter.test.ts`: every existing test keeps passing with a real `createTirionRunner` (temp runs dir) in place of `execFile`. Add one test: a pidfile pointing at a live sleeping process group (made as above) before `hunt()`. Assert that the process is killed and `hunt.orphan_killed` is logged before the first `hunt.attempt`.
- `test/real.test.ts`, `test/real-crew.test.ts`: keep passing, and change them only if a type change forces it.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs and the cookbook show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Tests set their own git identity through env (author and committer) for every git call, theirs and the child's; CI has no global git config.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used. Process-group kills need `spawn` with `detached: true`.
- Never run the real `tirion`, `gh`, Stryker, SonarQube or the picomatch fork from tests.
- Tests that start long-running processes kill them in `finally`, and `pgrep -lf "fake-tirion|tirion-worker"` must print nothing after the suite.
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `bin/tirion-worker.ts`, `src/agents/tirion-runner.ts`, `src/agents/hunter.ts`, `src/agents/real.ts`, `test/tirion-runner.test.ts`, `test/hunter.test.ts`, and `test/real.test.ts` / `test/real-crew.test.ts` only if forced. Do not change the store, the Auditor, gate 6, the workflow, the worktree module, the watchdog or the fixtures. If one needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `tirion-runner.ts` and `hunter.ts` at 90% lines or more.
- `npm test` logs no `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning.
- `test/real-crew.test.ts` passes with no global git config, 3 times in a row.
- No leftover processes after the suite.

## Verify (run each from `~/mn-hunt14` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-14-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-14-test.log; grep -c JOURNAL_ABSENT /tmp/mn-14-test.log
- npm run coverage > /tmp/mn-14-cov.log 2>&1; echo "exit=$?"; grep -E "All files|tirion-runner|hunter.ts|real.ts" /tmp/mn-14-cov.log
- H=$(mktemp -d); for i in 1 2 3; do HOME=$H GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME=$H node --test --test-timeout=120000 test/real-crew.test.ts > /tmp/mn-14-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-14-$i.log; done
- pgrep -lf "fake-tirion|tirion-worker" || echo "no leftover processes"

Commit message (the orchestrator uses it; do not commit yourself): feat: hunter runs tirion under omega's subagent supervisor

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about, especially the LocalSandbox policy and how you got full stdout.
