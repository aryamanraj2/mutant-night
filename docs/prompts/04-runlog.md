# Task 04: run log with hash chain + bin/verify-log.ts

Context: `src/store/db.ts` (task 03) holds mutant state. This task builds the event log every agent writes to: a human-readable `night-shift.log` and a hash-chained `events.jsonl` that anyone can verify was not edited. Spec: docs/Idea.md section 5, "Logs". This module is a shared contract: match the exported names and types exactly. No new npm dependencies.

Build:
1. `src/log/runlog.ts` exporting exactly:
   ```ts
   export const GENESIS_HASH: string;   // "0".repeat(64)

   export interface LogEvent {
     ts: string;                        // ISO 8601 (Date.toISOString())
     agent: string;                     // "saboteur", "hunter", "auditor", "system", "chaos", ...
     type: string;                      // machine-readable, e.g. "mutant.accepted"
     message: string;                   // the human line text
     data: Record<string, unknown>;
     prevHash: string;
     hash: string;
   }

   export function canonicalJson(value: unknown): string;
   // JSON with object keys sorted recursively (arrays keep their order), no whitespace.

   export function eventHash(prevHash: string, e: Pick<LogEvent, "ts" | "agent" | "type" | "message" | "data">): string;
   // sha256 hex of prevHash + canonicalJson({ ts, agent, type, message, data })

   export interface RunLog {
     append(agent: string, type: string, message: string, data?: Record<string, unknown>): LogEvent;
     headHash(): string;                // GENESIS_HASH when empty
     close(): void;
   }

   export interface RunLogOptions {
     now?: () => Date;                  // injectable clock for tests; default () => new Date()
   }

   export function openRunLog(dir: string, opts?: RunLogOptions): RunLog;
   // Creates dir if missing (recursive). Files: <dir>/events.jsonl and <dir>/night-shift.log.

   export type VerifyResult =
     | { ok: true; count: number; headHash: string }
     | { ok: false; count: number; line: number; reason: string };
   // count = events verified before the break; line is 1-based.

   export function verifyEvents(text: string): VerifyResult;
   export function verifyFile(path: string): VerifyResult;
   ```
2. Behaviour of `openRunLog` / `append` (crash safety matters here):
   - On open, if `events.jsonl` exists, the head hash is the `hash` of its last complete line, so the chain continues across restarts.
   - Torn tail: a SIGKILL can leave a last line without a trailing `\n`. On open, if the file does not end with `\n`, truncate it back to just after the last `\n` (or to empty), then append a normal event `agent "system"`, `type "log.torn_tail_dropped"`, message `dropped N bytes of an unfinished log line`, `data: { bytes: N }`. Never rewrite complete lines.
   - `append` builds the event, computes `hash = eventHash(prevHash, ...)`, writes `JSON.stringify(event) + "\n"` to events.jsonl, then the human line to night-shift.log. Each write: open the file in append mode, `writeSync`, `fsyncSync`, `closeSync` (or keep fds open from openRunLog and fsync after each write; you decide, but each event must be on disk when `append` returns).
   - Human line format: `HH:MM  <agent padded to 8 chars>  <message>` in local time, e.g. `02:14  saboteur  scan.js: 514 mutants, 136 survived`.
3. `verifyEvents`: walks the lines (ignore one trailing empty line). For each: parse JSON (else reason `"invalid JSON"`), check `prevHash` equals the previous event's hash, starting from `GENESIS_HASH` (else `"prevHash mismatch"`), recompute the hash (else `"hash mismatch"`). Return the first break.
4. `bin/verify-log.ts`:
   - `export function main(argv: string[], out: (line: string) => void): number`. `argv[0]` is the path, default `runs/events.jsonl`.
   - Missing file: prints `no log at <path>`, returns 2. OK: prints `OK <count> events, head <hash>`, returns 0. Broken: prints `BROKEN at line <line>: <reason> (<count> events verified before it)`, returns 1.
   - Runs `process.exitCode = main(process.argv.slice(2), console.log)` only when executed directly: `if (process.argv[1] === fileURLToPath(import.meta.url))`.
5. `sonar-project.properties`: change `sonar.sources=src` to `sonar.sources=src,bin` (bin now exists). No other change in that file.
6. `test/runlog.test.ts` (each test in its own temp dir from `fs.mkdtempSync(path.join(os.tmpdir(), "mn-"))`, removed after). Cover:
   - `canonicalJson` sorts nested keys, keeps array order, and equal objects with different key order give the same string.
   - First event has `prevHash === GENESIS_HASH`; the second's `prevHash` is the first's `hash`; `headHash()` follows.
   - Human log line format with an injected clock (pick a fixed local time and assert `HH:MM`, padding, message).
   - Reopen continues the chain: append 2, close, reopen, append 1, and `verifyFile` is OK with count 3.
   - Torn tail: write a partial line (no `\n`) to events.jsonl after 2 good events, reopen, and the partial line is gone, a `log.torn_tail_dropped` event with the right byte count is appended, and `verifyFile` is OK.
   - Tamper tests with `verifyEvents`: change `data` in line 2 gives `hash mismatch` at line 2 with count 1; delete line 2 of 3 gives `prevHash mismatch` at line 2; garbage line gives `invalid JSON`. Empty text is OK with count 0.
7. `test/verify-log.test.ts`: call `main` directly for the 3 cases (OK, broken, missing) and check return codes and printed lines. Also one test that runs the real script with `execFileSync(process.execPath, ["bin/verify-log.ts", <path>])` on a good log and checks the `OK` output, and one on a tampered log that checks exit status 1 (catch the error, read `status`).

Interfaces you must match: the exported names and types above, exactly. Do not import from `src/store/db.ts`; the log is independent of the store.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server if it is connected, and fix them; if it is not connected, say so.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Only create or change: `src/log/runlog.ts`, `bin/verify-log.ts`, `test/runlog.test.ts`, `test/verify-log.test.ts`, `sonar-project.properties`.

Done when:
- `npm run typecheck`, `npm test` and `npm run coverage` pass, with `runlog.ts` and `verify-log.ts` each at 90% lines or more.
- `node bin/verify-log.ts /nonexistent` prints `no log at /nonexistent` and exits 2.
- `git status --short` shows only the files listed above.

Verify (run and paste the FULL output, not a tail):
- git status --short
- npm run typecheck
- npm test
- npm run coverage
- node bin/verify-log.ts /nonexistent; echo "exit=$?"

Commit message (orchestrator uses it; do not commit yourself): feat: hash-chained run log and verify-log CLI

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube issues found and how you fixed them, (5) anything you were unsure about.
