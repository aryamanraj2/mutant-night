# Task 03: SQLite store for the mutant lifecycle

Context: The repo has the scaffold (task 01) and CI with SonarQube (task 02). This task builds `src/store/db.ts`. It is the shared interface every agent (Saboteur, Hunter, Auditor, Reporter) and the workflow code will use, so the exported names and types below are a contract: match them exactly. Spec: docs/Idea.md section 5, "Mutant lifecycle" and "Crash safety". Use `node:sqlite` (`DatabaseSync`), built into Node 22. No new npm dependencies.

Build:
1. `src/store/db.ts` exporting exactly:
   ```ts
   export type MutantStatus =
     | "queued" | "tested" | "killed" | "survived" | "hunting"
     | "auditing" | "accepted" | "rejected" | "stuck";

   export const MUTANT_STATUSES: readonly MutantStatus[];        // all 9, in the order above
   export const TERMINAL_STATUSES: readonly MutantStatus[];      // ["killed", "accepted", "rejected", "stuck"]
   export const TRANSITIONS: Readonly<Record<MutantStatus, readonly MutantStatus[]>>;
   //   queued   -> tested
   //   tested   -> killed | survived
   //   survived -> hunting
   //   hunting  -> auditing | stuck
   //   auditing -> accepted | rejected
   //   killed, accepted, rejected, stuck -> (none)

   export interface MutantInput {
     repo: string;          // e.g. "aryamanraj2/picomatch"
     commit: string;        // target repo commit sha
     file: string;          // path inside the target repo
     line: number;
     column: number;
     mutatorName: string;   // Stryker mutatorName
     replacement: string;   // Stryker replacement text
   }

   export interface Mutant extends MutantInput {
     key: string;
     status: MutantStatus;
     reason: string | null;           // why rejected / stuck
     attempts: number;                // Hunter attempts so far
     tirionSessionId: string | null;
     prUrl: string | null;
     createdAt: string;               // ISO 8601
     updatedAt: string;               // ISO 8601
   }

   export interface TransitionRecord {
     mutantKey: string;
     from: MutantStatus;
     to: MutantStatus;
     reason: string | null;
     at: string;                      // ISO 8601
   }

   export interface TransitionPatch {
     reason?: string;
     tirionSessionId?: string;
     prUrl?: string;
   }

   export class IllegalTransitionError extends Error {
     readonly key: string;
     readonly from: MutantStatus;
     readonly to: MutantStatus;
     constructor(key: string, from: MutantStatus, to: MutantStatus);  // plain fields, NO parameter properties
   }

   export function mutantKey(m: MutantInput): string;
   // sha256 hex of JSON.stringify([repo, commit, file, line, column, mutatorName, replacement]).
   // Never use Stryker's numeric ids.

   export interface Store {
     enqueue(m: MutantInput): Mutant;          // INSERT OR IGNORE with status "queued"; returns the stored row. Idempotent: a second call returns the existing row unchanged.
     get(key: string): Mutant | undefined;
     transition(key: string, to: MutantStatus, patch?: TransitionPatch): Mutant;
     bumpAttempts(key: string): number;        // attempts + 1 in one transaction, returns the new value
     nextUnfinished(): Mutant | undefined;     // first mutant whose status is not terminal, ORDER BY rowid (insertion order)
     countByStatus(): Record<MutantStatus, number>;  // every status present as a key, 0 when none
     history(key: string): TransitionRecord[]; // oldest first
     close(): void;
   }

   export function openStore(path: string): Store;   // path may be ":memory:"
   ```
2. Schema, created by `openStore` with `CREATE TABLE IF NOT EXISTS`:
   ```sql
   CREATE TABLE IF NOT EXISTS mutants (
     key TEXT PRIMARY KEY,
     repo TEXT NOT NULL,
     commit_sha TEXT NOT NULL,
     file TEXT NOT NULL,
     line INTEGER NOT NULL,
     col INTEGER NOT NULL,
     mutator TEXT NOT NULL,
     replacement TEXT NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('queued','tested','killed','survived','hunting','auditing','accepted','rejected','stuck')),
     reason TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     tirion_session_id TEXT,
     pr_url TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS transitions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     mutant_key TEXT NOT NULL REFERENCES mutants(key),
     from_status TEXT NOT NULL,
     to_status TEXT NOT NULL,
     reason TEXT,
     at TEXT NOT NULL
   );
   ```
   On open, run: `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = FULL`, `PRAGMA foreign_keys = ON`, `PRAGMA busy_timeout = 5000`.
3. Crash safety rules for `transition` (this is what the Future AGI judges look at):
   - The whole thing is ONE transaction: `BEGIN IMMEDIATE`, read current status, validate against `TRANSITIONS`, `UPDATE mutants` (status, updated_at, and any patch fields given), `INSERT INTO transitions`, `COMMIT`. On any error: `ROLLBACK` and rethrow.
   - Illegal move: throw `IllegalTransitionError` and change nothing. Unknown key: throw `Error("unknown mutant: <key>")` and change nothing.
   - Patch fields not given keep their current value.
   - Use prepared statements with `?` parameters. No SQL built by string concatenation of values.
4. `test/store.test.ts` (node:test, each test uses its own `openStore(":memory:")`, except the file test below). Cover:
   - `mutantKey` is a 64-char hex, the same for equal inputs, and different when any one of the 7 fields changes.
   - `enqueue` returns status "queued", attempts 0, nulls; calling it twice gives one row and the same `createdAt`.
   - The full happy path queued → tested → survived → hunting → auditing → accepted, with `history` returning 5 records in order.
   - The killed path and the stuck path (with reason).
   - Every illegal move throws `IllegalTransitionError` with correct `key/from/to`, and the row and history are unchanged afterwards. Test at least: queued → accepted, killed → hunting, accepted → rejected, and the same status to itself.
   - Unknown key throws and writes nothing.
   - Patch fields: `tirionSessionId` set on hunting stays after the move to auditing; `prUrl` and `reason` stored.
   - `bumpAttempts` returns 1, 2, 3.
   - `nextUnfinished` skips terminal rows, returns insertion order, returns undefined when all are terminal.
   - `countByStatus` has all 9 keys.
   - Persistence: open a store on a file in a temp dir (`fs.mkdtempSync(path.join(os.tmpdir(), "mn-"))`), enqueue and transition, `close()`, reopen the same path, and the row and history are still there. Remove the temp dir after.

Interfaces you must match: the exported names and types above, exactly.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Node prints "ExperimentalWarning: SQLite is an experimental feature" on Node 22. That is expected; do not suppress it with flags or code.

Only create `src/store/db.ts` and `test/store.test.ts`. Change no other file.

Done when:
- `npm run typecheck`, `npm test` and `npm run coverage` pass. `src/store/db.ts` has at least 90% line and branch coverage.
- `git status --short` shows only the two new files.

Verify (run and paste output):
- git status --short
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: SQLite store with mutant lifecycle transitions

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube issues found and how you fixed them, (5) anything you were unsure about.
