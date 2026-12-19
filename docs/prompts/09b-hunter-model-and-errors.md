# Task 09b: Hunter fix, explicit model and provider error classes

Context: task 09 is built and uncommitted in this worktree (`~/mn-hunter`, branch `feat/hunter`): `src/agents/hunter.ts`, `test/fixtures/fake-tirion.ts`, `test/hunter.test.ts`. The orchestrator ran it once against the real picomatch fork and found two problems:

1. Headless Tirion picked a broken saved model profile and failed with exit 1: `provider request failed: Claude's service couldn't find the model gpt-6-luna · choose another model`. Passing `--build-provider-profile claude-plan --build-base-model claude-sonnet-5-5` fixed it: the same mutant reached `auditing` in 25 s.
2. That config error was classified `failed`, so it spent an attempt. Overnight, every mutant would go `stuck` within seconds. Provider outages such as `provider stream failed: claude-plan had a server error · try again` and `Claude Code stopped before it answered` are also exit 1 and also spend attempts today, though they are transient.

Work in the worktree you were opened in, on branch `feat/hunter`. Do not switch branches. If you were opened in `~/mutant-night`, run every command as `cd ~/mn-hunter && ...` and create nothing in `~/mutant-night`.

## Change

### `src/agents/hunter.ts`
- `HunterDeps` gets `baseModel?: string`. When set, `tirionArgs` appends `--build-base-model <baseModel>` (next to the existing `--build-provider-profile`).
- `classify` for a non-zero exit uses one detail text: the `error` field of the parsed result JSON (if any) plus stderr. Do not match against `final_text` or the rest of stdout, because a model's answer can say "500 tests" or "rate limit".
  - Exit 2, or any exit whose detail matches `/couldn't find the model|choose another model|unknown model|no such model/i`: `{ kind: "bad-flags" }`. Update its comment: a bug in our call or in Tirion's config, never retried.
  - Exit 75, or exit 1 whose detail matches `/rate.?limit|\b429\b|overloaded|server error|stream failed|stopped before it answered|\b50[0-4]\b/i`: `{ kind: "transient" }`.
  - Everything else stays as today.
- The `bad-flags` error thrown in `runUntilSettled` uses the same detail as `describeFailure` (JSON `error` first, then stderr), so the message names the model problem.

### `test/fixtures/fake-tirion.ts`
New modes:
- `model-missing`: stderr `provider request failed: Claude's service couldn't find the model gpt-6-luna · choose another model`, exit 1.
- `servererror-then-write`: the first call writes stderr `provider stream failed: claude-plan had a server error · try again` and exits 1; later calls behave like `write`.

### `test/hunter.test.ts`
Add:
- `baseModel` is passed as `--build-base-model <m>`, and is absent when unset.
- `model-missing`: `hunt` throws, the message contains `couldn't find the model`, status stays `hunting`, attempts stay 1.
- `servererror-then-write`: one `hunt.retry`, then `auditing`, attempts still 1.
- `classify` unit cases: exit 1 with a JSON `error` field saying `server error` is transient; exit 1 whose stdout `final_text` contains `500 tests` or `rate limit` but whose stderr says only `boom` is `failed`; exit 1 with `couldn't find the model` in the JSON `error` field is `bad-flags`.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%.
- No secrets in code.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep.
- Do not run git add, git commit or git push. Leave all changes uncommitted.

Change only the three files above. Do not change the store, the worktree module, the workflow or `.env.example` (task 12 wires the env vars).

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `src/agents/hunter.ts` at 85% lines or more.
- `git status --short` in `~/mn-hunter` shows only the three files (plus this prompt if it shows as committed, nothing else).

## Verify (run these from `~/mn-hunter` and paste the full output; run each command on its own, not piped into tail, so its exit code shows)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-hunter-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-hunter-test.log
- npm run coverage > /tmp/mn-hunter-cov.log 2>&1; echo "exit=$?"; grep -E "All files|hunter" /tmp/mn-hunter-cov.log

Commit message (unchanged; the orchestrator commits 09 and 09b together): feat: hunter drives Tirion headless to kill one mutant

Plan first: show the plan in 3 to 6 lines, then build.

Report back with: (1) what you changed in 2 to 4 lines, (2) the files changed, (3) the full output of the verify commands, (4) anything you were unsure about.
