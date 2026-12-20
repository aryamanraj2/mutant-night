# Task 17: Reporter delivery: a model-written summary, Discord, and the report at the end of the night

Context: task 15 built `src/report/data.ts` (`buildReport`, `ReportData`), `src/report/html.ts`, `src/report/terminal.ts` and `bin/report.ts`, which writes `<runsDir>/morning-report.html` and prints a terminal summary. Idea.md section 5 ("Morning report") also wants a Discord message and a short summary in the Reporter's own voice, written by Omega's model (the only model call in the project besides Tirion). Idea.md section 6 says: every agent that uses a model sets `providerDefaults: false` and a `spendBudget: { maxRunUsd }` cap. Today nobody runs the report when the night ends.

Work in the worktree you were opened in (`~/mn-deliver17`), on branch `feat/reporter-delivery`. Do not switch branches. Run `npm ci` once before anything else.

Read first: `src/report/*.ts`, `bin/report.ts`, `bin/watchdog.ts`, and in `node_modules/@future-agi/omega-core/dist/`: `framework.d.ts` (`agent`, `runAgent`, `RunAgentOptions`, `providerDefaults`, `spendBudget`), `spend-budget.d.ts` (`maxRunUsd`), and `testing.d.ts` (`scriptedModel`, `functionModel`) for keyless tests.

## Build

### 1. `src/report/summary.ts` (new)
```ts
export interface SummaryOptions { model?: string; maxRunUsd: number; runner?: (prompt: string) => Promise<string> }
/** 2 to 4 sentences in the Reporter's voice. Never throws: any failure returns fallbackSummary(data). */
export async function writeSummary(data: ReportData, opts: SummaryOptions): Promise<{ text: string; source: "model" | "fallback"; error?: string }>;
export function fallbackSummary(data: ReportData): string;   // deterministic, built from the numbers
```
- The Reporter agent: `agent({ id: "reporter", name: "Reporter", instructions, model: opts.model, providerDefaults: false })`, run with `runAgent(..., { spendBudget: { maxRunUsd: opts.maxRunUsd, mode: "block" } })` (use the exact option names the types give).
- The prompt hands the model only numbers and short strings from `ReportData` (scariest sentence, score, counts, chaos kills, repeated steps, rejection reasons, stuck count), never file contents or env values. Instructions: honest, plain, a little fun; mention rejections and stuck mutants, not only wins; no markdown headings; at most 600 characters. Truncate the model's text at 600 characters on a word boundary.
- No `opts.model` (empty `OMEGA_MODEL`) means no model call: return the fallback with `source: "fallback"`.
- The model for the night is AWS Bedrock through Omega's own Bedrock provider: `OMEGA_MODEL=bedrock:<model or inference profile id>` (the night uses Amazon Nova 2 Lite, for example `bedrock:us.amazon.nova-2-lite-v1:0`; the exact id comes from `aws bedrock list-inference-profiles`), signed with the shared AWS profile from `AWS_PROFILE` and `AWS_REGION` (see `bedrock-provider.d.ts`: `createBedrockProvider`, `profile`, `region`). Credentials stay in `~/.aws`, never in `.env` or code. Add one test that resolves a `bedrock:` model string to Omega's Bedrock provider with a fake credentials source and no network call, if the types offer a seam for that (`createBedrockProviderFromModel`, `readFile`/`env` options); if they do not, say so in the report.
- `opts.runner` is the test seam. Tests use it or Omega's `scriptedModel`/`functionModel`; they never call a real provider.

### 2. `src/report/discord.ts` (new)
```ts
export function discordMessage(data: ReportData, summary: string, reportPath: string): { content: string };
export async function postDiscord(webhookUrl: string, body: { content: string }, fetchImpl?: typeof fetch): Promise<{ ok: true } | { ok: false; error: string }>;
```
- `content` is at most 2000 characters (Discord's limit): summary, score before → after, counts, Insomnia kills and repeated steps, number needing you, up to 5 PR links, then `Full report: <reportPath>`. Cut the PR list first when it is too long.
- `postDiscord`: POST JSON, `allowed_mentions: { parse: [] }` so nothing in the text pings anyone. On HTTP 429 wait `retry_after` seconds (cap 30 s) and retry once. Any other failure returns `{ ok: false, error }`. **The webhook URL is a secret:** it never appears in an error, a log line, the report or stdout. A test checks that.

### 3. `bin/report.ts`
- After building the data: `writeSummary` with `model: env.OMEGA_MODEL` (empty means none) and `maxRunUsd: Number(env.OMEGA_MAX_RUN_USD ?? "2")` (not a positive number: print an error, return 2). The HTML gets the summary under the headline (`renderHtml` takes it as an optional second argument; change `html.ts` and its test for that), and the terminal output starts with it.
- `--discord`: post when `DISCORD_WEBHOOK_URL` is set; print `discord: sent` or `discord: failed (<error>)`, never the URL. `--discord` with no URL prints `discord: DISCORD_WEBHOOK_URL is not set` and still returns 0, because the HTML is the main output.
- `--log`: append one event to the run log as agent `reporter`: type `report.written`, message `morning report written (<n> accepted, <m> need you)`, data `{ path, summarySource, discord: "sent" | "failed" | "off" }`. Only the watchdog passes `--log`, and it does so after the crew has stopped, so the log still has a single writer.

### 4. `bin/watchdog.ts`
When the night ends with `watchdog.done` or `watchdog.deadline` (not on `watchdog.stopped`, `bad_args` or `gave_up`), after that event is logged, run `bin/report.ts --log --discord` once as a child with the same env (`spawn` with an argument array, `stdio: "inherit"`), wait for it, and keep the watchdog's own return code whatever the report returns. `REPORT_AT_END=0` turns this off (tests that do not care set it). Keep `.env.example` in sync: add `REPORT_AT_END` (default 1) with a comment, and say next to `OMEGA_MODEL` that empty means the fallback summary.

### 5. Tests
- `test/report-summary.test.ts`: the model path with the runner seam (text returned, truncated at 600); a throwing runner gives the fallback with `error`; no model gives the fallback without calling the runner; one test runs the real `agent` + `runAgent` path with Omega's `scriptedModel` or `functionModel` (no network) to prove the wiring and that `providerDefaults: false` and the spend budget are passed.
- `test/report-discord.test.ts`: the message stays at or under 2000 characters with 50 accepted PRs; 429 then 204 succeeds after one retry (use a short `retry_after` in the fake); 500 returns an error that does not contain the webhook URL; `allowed_mentions` is sent.
- `test/report-bin.test.ts`: `--discord` with a local `node:http` server as the webhook (URL from `DISCORD_WEBHOOK_URL`) receives one message; `--log` appends exactly one `report.written` event and `verifyFile` stays OK; stdout never contains the webhook URL.
- `test/watchdog.test.ts`: keep every test (set `REPORT_AT_END=0` where a test does not care). Add: a fake crew that finishes runs the report once (the HTML exists and the log ends with `report.written` after `watchdog.done`); a SIGINT stop does not run it.

## Constraints
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs and the cookbook show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync). Tests never read the real `.env` and never reach Discord or a model provider.
- The SonarQube MCP server is not connected, so avoid the usual smells by hand: no nested ternaries, no empty catch blocks, no unused imports or variables, sort() always gets a comparator, cognitive complexity under 15 per function, functions nested no more than 4 levels deep (test helpers at top level). Child processes only through `execFile` or `spawn` with an argument array, never a shell.
- Never work around a type error with a cast or a variable. If a type says an option does not exist, it is not used. No new dependencies (`fetch` is built in).
- Every test run you start has a time limit (`node --test --test-timeout=120000 ...`), runs in the foreground, and is not piped into tail.
- Do not run git add, git commit or git push in this repo. Leave all changes uncommitted.

Create or change only: `src/report/summary.ts`, `src/report/discord.ts`, `src/report/html.ts`, `bin/report.ts`, `bin/watchdog.ts`, `.env.example`, `test/report-summary.test.ts`, `test/report-discord.test.ts`, `test/report-html.test.ts`, `test/report-bin.test.ts`, `test/watchdog.test.ts`. If anything else needs a change, stop and say why.

## Done when
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `summary.ts`, `discord.ts` and `bin/report.ts` at 90% lines or more.
- `test/watchdog.test.ts` passes 3 times in a row.
- A fake night under the watchdog ends with `watchdog.done` then `report.written`, and `node bin/verify-log.ts` prints OK.

## Verify (run each from `~/mn-deliver17` and paste the full output)
- git branch --show-current
- git status --short
- npm run typecheck; echo "exit=$?"
- npm test > /tmp/mn-17-test.log 2>&1; echo "exit=$?"; grep -E "^# (pass|fail|cancelled)" /tmp/mn-17-test.log
- npm run coverage > /tmp/mn-17-cov.log 2>&1; echo "exit=$?"; grep -E "All files|report|watchdog" /tmp/mn-17-cov.log
- for i in 1 2 3; do node --test --test-timeout=120000 test/watchdog.test.ts > /tmp/mn-17-$i.log 2>&1; echo "run $i exit=$?"; grep -E "^# (pass|fail)" /tmp/mn-17-$i.log; done
- R=$(mktemp -d); NIGHT_RUNS_DIR=$R OMEGA_MODEL= WATCHDOG_RESTART_MS=100 node bin/watchdog.ts --seed-fake 5; tail -3 $R/night-shift.log; node bin/verify-log.ts $R/events.jsonl

Commit message (the orchestrator uses it; do not commit yourself): feat: reporter summary, discord delivery and report at the end of the night

Plan first: show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built, in 3 to 6 lines, (2) the files you created or changed, (3) the full output of the verify commands, (4) the SonarQube smells you avoided or could not check, (5) anything you were unsure about, especially the exact `runAgent` options you used for the spend budget and provider defaults.
