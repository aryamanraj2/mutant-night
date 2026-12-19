# Task 11: Auditor gate 6, a PR on the fork and the SonarQube quality gate

Context: merged on main: store, run log, workflow (still with fake agents), watchdog, Saboteur, git worktrees, Hunter (09), and Auditor gates 1 to 5 (10, `src/agents/auditor.ts`). A mutant that passes gates 1 to 5 stays `auditing` with Tirion's test committed on its branch `mutant/<key 12>`. This task adds gate 6 from docs/Idea.md section 5 ("Auditor gates"): push that branch to our fork, open a PR on the fork, read the SonarQube Cloud quality gate for that PR, and only then move the mutant to `accepted` (or `rejected`). Task 12 (built in parallel) wires the agents into the workflow; a later small task switches it from `runGates` to the `audit` function you build here.

The target fork is `aryamanraj2/picomatch` (default branch `master`). Its SonarQube Cloud project is `aryamanraj2_picomatch` (Automatic Analysis, so every PR inside the fork gets a PR analysis). The fork's clone has `origin` = `https://github.com/aryamanraj2/picomatch` and no upstream remote. `gh` treats the clone as a fork of `micromatch/picomatch` and may default PRs to the upstream repo, so every `gh` call must name the repo explicitly. **A PR or push to the upstream repo must be impossible.**

Work in the worktree you were opened in (`~/mn-gate6`), on branch `feat/gate6`. Do not switch branches. Run `npm ci` once before anything else.

## Build

### 1. `src/store/db.ts`: one new method
```ts
/** Set pr_url (and updated_at) without changing status, in one transaction. Throws on an unknown key, and on a mutant whose status is not `auditing`. Returns the updated mutant. */
setPrUrl(key: string, prUrl: string): Mutant;
```
Add it to the `Store` interface and `openStore`. No schema change (the `pr_url` column exists). No transitions row (status does not change). Tests in `test/store.test.ts`: sets the URL, keeps the status, throws for unknown key, throws for a mutant not in `auditing`.

### 2. `src/agents/gate6.ts`
```ts
import type { AuditorDeps, AuditOutcome } from "./auditor.ts";

export interface Gate6Deps extends AuditorDeps {
  githubRepo: string;            // "aryamanraj2/picomatch": the fork, never upstream
  baseBranch: string;            // "master"
  remote?: string;               // default "origin"
  gh?: string[];                 // command prefix, default ["gh"]; tests pass [process.execPath, "<fake-gh.ts>"]
  sonar: {
    projectKey: string;          // "aryamanraj2_picomatch"
    token: string;               // from SONAR_TOKEN; never logged
    baseUrl?: string;            // default "https://sonarcloud.io"
  };
  poll?: { intervalMs: number; timeoutMs: number };   // default 20 s, 15 min
  fetch?: typeof globalThis.fetch;                    // tests inject a fake
  sleep?: (ms: number) => Promise<void>;
}

export type GateStatus = { state: "pending" } | { state: "ok" } | { state: "error"; reason: string };

/** Throws unless the remote's URL names githubRepo (https://github.com/<repo>[.git], git@github.com:<repo>.git, or a local path ending in /<repo> or /<repo>.git). */
export async function assertRemoteIsFork(dir: string, remote: string, githubRepo: string): Promise<void>;

/** Reuse the PR for this head branch if one exists in any state, else open one. Returns { number, url }. */
export async function findOrOpenPr(deps: Gate6Deps, m: Mutant, branch: string): Promise<{ number: number; url: string }>;

/** One read of GET <baseUrl>/api/qualitygates/project_status?projectKey=<key>&pullRequest=<n> with header Authorization: Bearer <token>. */
export async function readQualityGate(deps: Gate6Deps, prNumber: number): Promise<GateStatus>;

export type FinalOutcome = AuditOutcome | { verdict: "accepted"; prUrl: string };

/** Gates 1 to 6 for one mutant. */
export async function audit(deps: Gate6Deps, key: string): Promise<FinalOutcome>;
```

`audit(deps, key)` order. Crash safety: the status or the PR URL is written before each next side effect, and every side effect is safe to repeat.
1. `m = store.get(key)`; missing: throw. Status other than `auditing`: return `skipped`, no side effects.
2. If `m.prUrl` is null: run `runGates(deps, key)` (gates 1 to 5). Anything other than `gates-passed`: return it unchanged. Then:
   a. `wt = await ensureWorktree(repoDir, worktreesDir, key, m.commit, false)`.
   b. `assertRemoteIsFork(wt.dir, remote, githubRepo)`.
   c. Push: `git(wt.dir, ["push", "--force", "--no-verify", remote, `${wt.branch}:refs/heads/${wt.branch}`])`. Before pushing, check `wt.branch` matches `/^mutant\/[0-9a-f]{12}$/` and throw if not, so a force push can only ever hit a mutant branch. Re-pushing the same commit after a crash is a no-op.
   d. `findOrOpenPr`: first `gh pr list --repo <githubRepo> --head <branch> --state all --json number,url --limit 1`. If it returns a PR, reuse it (never open a second one). Else `gh pr create --repo <githubRepo> --base <baseBranch> --head <branch> --title "test: kill mutant <key 8> (<mutatorName> at <file>:<line>)" --body <body>`; the body says which mutant (mutator, file:line:column, replacement), that it was written by Tirion and passed Auditor gates 1 to 5, and that it lives only on the fork. Parse the PR URL from the last stdout line. Every `gh` call goes through `execFile` with an argument array.
   e. Check the URL matches `https://github.com/<githubRepo>/pull/<n>`; anything else: throw (do not store it).
   f. `store.setPrUrl(key, url)`, then log `audit.pr_opened` (`mutant <key 8>: PR #<n> opened on <githubRepo>`, data `{ key, prUrl, prNumber, reused }`).
3. If `m.prUrl` was already set (crash retry): skip gates 1 to 5, the push and the PR; take the PR number from the stored URL.
4. Poll `readQualityGate` every `intervalMs` until it is not `pending` or `timeoutMs` has passed:
   - `projectStatus.status` `OK`: `{ state: "ok" }`. `ERROR`: `{ state: "error", reason }` with the failed conditions (`metricKey`, `actualValue`, `comparator`, `errorThreshold`) joined. `NONE`, a missing status, HTTP 404 (PR not analyzed yet), HTTP 5xx and network errors: `pending`.
   - HTTP 401 or 403: throw (`SonarQube rejected the token`): our config bug, never a verdict on the mutant. The status stays `auditing` with the PR URL stored.
   - Never print or log the token. Error messages and log data must not contain it.
5. `ok`: `store.transition(key, "accepted", { prUrl })`, log `audit.accepted` (`mutant <key 8>: accepted, PR #<n>, quality gate PASSED`, data `{ key, prUrl }`), return `{ verdict: "accepted", prUrl }`.
   `error`: `store.transition(key, "rejected", { reason: "gate 6: quality gate failed (<reason>)" })`, log `audit.rejected` with `gate: 6`, return rejected.
   Timeout: reject the same way with reason `gate 6: quality gate not reported within <minutes> min`. Add a `// ponytail:` comment that a long SonarQube outage rejects good tests, and that the upgrade is to leave the mutant in `auditing` for a later pass.
   The gate is always read from the API. Never assume OK.

### 3. `test/fixtures/fake-gh.ts`
A stand-in for `gh`. State lives in the JSON file named by `FAKE_GH_STATE` (`{ prs: [{ number, url, head }] }`, created on first use). Every call appends its argv as one JSON line to `<state>.args`. Supports `pr list --repo R --head B ...` (prints a JSON array with the matching PRs, `[]` if none) and `pr create --repo R --base X --head B ...` (adds a PR `https://github.com/<R>/pull/<n>` and prints that URL). `FAKE_GH_MODE=upstream` makes `pr create` print `https://github.com/micromatch/picomatch/pull/1` instead. `FAKE_GH_MODE=fail` exits 1 with a message on stderr.

### 4. `test/gate6.test.ts`
Fixture: a temp git repo like `test/auditor.test.ts` (git identity via env), a bare repo at `<tmp>/remotes/aryamanraj2/picomatch.git` set as `origin`, a mutant moved to `auditing` with a killing test in its worktree, `githubRepo: "aryamanraj2/picomatch"`, `gh: [process.execPath, "<path to fake-gh.ts>"]`, a fake `fetch` that returns queued responses and records the URLs and headers it got, a `sleep` that resolves at once, and `poll: { intervalMs: 1, timeoutMs: 50 }`. Use `[process.execPath, "--test"]` as the suite command. Cover:
- Happy path: fetch returns 404, then `NONE`, then `OK`. Result `accepted`; status `accepted` with `prUrl` set; the branch exists in the bare remote at the worktree's HEAD commit; fake gh was called with `--repo aryamanraj2/picomatch`, `--base master` and `--head mutant/<key 12>`; the fetch URL has `projectKey` and `pullRequest=<n>`; the header is `Bearer <token>`; `audit.pr_opened` and `audit.accepted` are logged.
- An existing PR for the branch (seed the fake gh state): reused, `pr create` never called, `reused: true` in the log data.
- Crash retry after the PR was stored (call `setPrUrl` by hand, status `auditing`): no gate suite run, no push, no `gh` call; polls and accepts.
- Crash between `pr create` and `setPrUrl` (seed fake gh state with the PR, `prUrl` null): one PR in the fake state at the end, not two.
- `ERROR` with a failed condition: `rejected`, reason starts `gate 6: quality gate failed` and names the metric.
- Always pending: rejected with `gate 6: quality gate not reported within`.
- HTTP 401: `audit` throws, status still `auditing`, `prUrl` stored, and neither the error message nor the run log files contain the token.
- `FAKE_GH_MODE=upstream`: throws, `prUrl` stays null, status `auditing`.
- `origin` pointing at `<tmp>/remotes/micromatch/picomatch.git`: throws before any push (the bare repo has no mutant branch) and before any `gh` call.
- `assertRemoteIsFork` unit cases: https with and without `.git`, `git@github.com:`, local path, and a wrong repo that throws.
- A mutant failing gate 4 never reaches the push or `gh`.
- A mutant not in `auditing`: `skipped`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Tests use a made-up token such as `sq-test-token`. Never call the real GitHub or SonarQube from tests.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level), simple regexes without nested quantifiers. Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used.
- Every test run you start has a time limit (`node --test --test-timeout=60000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. (Git inside temp test repos is fine.) Never run `gh pr create` or push to GitHub for real. Leave all changes uncommitted.

Create or change only: `src/store/db.ts`, `test/store.test.ts`, `src/agents/gate6.ts`, `test/fixtures/fake-gh.ts`, `test/gate6.test.ts`. No new npm dependencies. Do not change `src/agents/auditor.ts`, the Hunter, the worktree module, the workflow or `.env.example`. If one needs a change, stop and say why in your report.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/gate6.ts` at 85% lines or more.
- `node --test --test-timeout=60000 test/gate6.test.ts` passes 3 times in a row.
- `git status --short` shows only the five files above.

## Verify (run each from `~/mn-gate6` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-g6-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-g6-test.log
- npm run coverage > /tmp/mn-g6-cov.log 2>&1; echo "exit=$?"; grep -E "All files|gate6|db.ts" /tmp/mn-g6-cov.log
- for i in 1 2 3; do node --test --test-timeout=60000 test/gate6.test.ts > /tmp/mn-g6-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-g6-$i.log; done

Commit message (the orchestrator uses it; do not commit yourself): feat: auditor gate 6, PR on the fork and SonarQube quality gate

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about.
