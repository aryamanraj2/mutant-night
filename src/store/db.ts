import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

export type MutantStatus =
  | "queued"
  | "tested"
  | "killed"
  | "survived"
  | "hunting"
  | "auditing"
  | "accepted"
  | "rejected"
  | "stuck";

export const MUTANT_STATUSES: readonly MutantStatus[] = [
  "queued",
  "tested",
  "killed",
  "survived",
  "hunting",
  "auditing",
  "accepted",
  "rejected",
  "stuck",
];

export const TERMINAL_STATUSES: readonly MutantStatus[] = ["killed", "accepted", "rejected", "stuck"];

export const TRANSITIONS: Readonly<Record<MutantStatus, readonly MutantStatus[]>> = {
  queued: ["tested"],
  tested: ["killed", "survived"],
  survived: ["hunting"],
  hunting: ["auditing", "stuck"],
  // No "hunting" here on purpose: sendBack() is the only way back, because it also bumps attempts and clears the PR and session.
  auditing: ["accepted", "rejected"],
  killed: [],
  accepted: [],
  rejected: [],
  stuck: [],
};

export interface MutantInput {
  repo: string;
  commit: string;
  file: string;
  line: number;
  column: number;
  mutatorName: string;
  replacement: string;
  endLine?: number;
  endColumn?: number;
}

export interface Mutant extends Omit<MutantInput, "endLine" | "endColumn"> {
  endLine: number | null;
  endColumn: number | null;
  key: string;
  status: MutantStatus;
  reason: string | null;
  attempts: number;
  tirionSessionId: string | null;
  prUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransitionRecord {
  mutantKey: string;
  from: MutantStatus;
  to: MutantStatus;
  reason: string | null;
  at: string;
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

  constructor(key: string, from: MutantStatus, to: MutantStatus) {
    super(`illegal transition for mutant ${key}: ${from} -> ${to}`);
    this.name = "IllegalTransitionError";
    this.key = key;
    this.from = from;
    this.to = to;
  }
}

export function mutantKey(m: MutantInput): string {
  const fields: Array<string | number> = [m.repo, m.commit, m.file, m.line, m.column, m.mutatorName, m.replacement];
  if (typeof m.endLine === "number" && typeof m.endColumn === "number") {
    fields.push(m.endLine, m.endColumn);
  }
  const payload = JSON.stringify(fields);
  return createHash("sha256").update(payload).digest("hex");
}

export interface Store {
  enqueue(m: MutantInput): Mutant;
  get(key: string): Mutant | undefined;
  transition(key: string, to: MutantStatus, patch?: TransitionPatch): Mutant;
  bumpAttempts(key: string): number;
  /** auditing -> hunting in one transaction: stores the reason, bumps attempts, clears pr_url and tirion_session_id. */
  sendBack(key: string, reason: string): Mutant;
  /** How many times the mutant was sent back, counted from the transitions table. */
  sendBacks(key: string): number;
  /** Set pr_url (and updated_at) without changing status, in one transaction. Throws on an unknown key, and on a mutant whose status is not `auditing`. Returns the updated mutant. */
  setPrUrl(key: string, prUrl: string): Mutant;
  nextUnfinished(): Mutant | undefined;
  /** Every mutant, ordered by file, line, column, key. Read only. */
  all(): Mutant[];
  countByStatus(): Record<MutantStatus, number>;
  history(key: string): TransitionRecord[];
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mutants (
  key TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  file TEXT NOT NULL,
  line INTEGER NOT NULL,
  col INTEGER NOT NULL,
  mutator TEXT NOT NULL,
  replacement TEXT NOT NULL,
  end_line INTEGER,
  end_col INTEGER,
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
`;

type Row = Record<string, SQLInputValue>;

function toMutant(row: Row): Mutant {
  return {
    key: row.key as string,
    repo: row.repo as string,
    commit: row.commit_sha as string,
    file: row.file as string,
    line: row.line as number,
    column: row.col as number,
    mutatorName: row.mutator as string,
    replacement: row.replacement as string,
    endLine: (row.end_line ?? null) as number | null,
    endColumn: (row.end_col ?? null) as number | null,
    status: row.status as MutantStatus,
    reason: row.reason as string | null,
    attempts: row.attempts as number,
    tirionSessionId: row.tirion_session_id as string | null,
    prUrl: row.pr_url as string | null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function openStore(path: string): Store {
  const db = new DatabaseSync(path);
  // First, so every statement below waits for a lock held by another connection instead of failing.
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = FULL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);

  const insertMutant = db.prepare(
    `INSERT OR IGNORE INTO mutants
       (key, repo, commit_sha, file, line, col, mutator, replacement, end_line, end_col, status, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)`,
  );
  const selectMutant = db.prepare("SELECT * FROM mutants WHERE key = ?");
  const updateMutant = db.prepare(
    `UPDATE mutants
        SET status = ?, updated_at = ?, reason = ?, tirion_session_id = ?, pr_url = ?
      WHERE key = ?`,
  );
  const insertTransition = db.prepare(
    "INSERT INTO transitions (mutant_key, from_status, to_status, reason, at) VALUES (?, ?, ?, ?, ?)",
  );
  const bumpStmt = db.prepare("UPDATE mutants SET attempts = attempts + 1, updated_at = ? WHERE key = ?");
  const setPrUrlStmt = db.prepare("UPDATE mutants SET pr_url = ?, updated_at = ? WHERE key = ?");
  const selectAttempts = db.prepare("SELECT attempts FROM mutants WHERE key = ?");
  const sendBackStmt = db.prepare(
    `UPDATE mutants
        SET status = 'hunting', updated_at = ?, reason = ?, attempts = attempts + 1, pr_url = NULL, tirion_session_id = NULL
      WHERE key = ?`,
  );
  const selectSendBacks = db.prepare(
    "SELECT COUNT(*) AS n FROM transitions WHERE mutant_key = ? AND from_status = 'auditing' AND to_status = 'hunting'",
  );
  // Keys are sha256 hashes: ordering by key spreads the queue over the whole file and is stable across restarts.
  const selectNext = db.prepare(
    `SELECT * FROM mutants
      WHERE status NOT IN ('killed','accepted','rejected','stuck')
      ORDER BY key LIMIT 1`,
  );
  const selectAll = db.prepare("SELECT * FROM mutants ORDER BY file, line, col, key");
  const selectCounts = db.prepare("SELECT status, COUNT(*) AS n FROM mutants GROUP BY status");
  const selectHistory = db.prepare(
    "SELECT mutant_key, from_status, to_status, reason, at FROM transitions WHERE mutant_key = ? ORDER BY id",
  );

  function inTransaction<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  function get(key: string): Mutant | undefined {
    const row = selectMutant.get(key) as Row | undefined;
    return row === undefined ? undefined : toMutant(row);
  }

  return {
    enqueue(m: MutantInput): Mutant {
      const key = mutantKey(m);
      const now = new Date().toISOString();
      insertMutant.run(
        key,
        m.repo,
        m.commit,
        m.file,
        m.line,
        m.column,
        m.mutatorName,
        m.replacement,
        m.endLine ?? null,
        m.endColumn ?? null,
        now,
        now,
      );
      return get(key) as Mutant;
    },

    get,

    transition(key: string, to: MutantStatus, patch: TransitionPatch = {}): Mutant {
      return inTransaction(() => {
        const row = selectMutant.get(key) as Row | undefined;
        if (row === undefined) {
          throw new Error(`unknown mutant: ${key}`);
        }
        const current = toMutant(row);
        if (!TRANSITIONS[current.status].includes(to)) {
          throw new IllegalTransitionError(key, current.status, to);
        }
        const now = new Date().toISOString();
        // An accepted mutant keeps no reason from an earlier, sent-back round.
        const reason = patch.reason ?? (to === "accepted" ? null : current.reason);
        updateMutant.run(
          to,
          now,
          reason,
          patch.tirionSessionId ?? current.tirionSessionId,
          patch.prUrl ?? current.prUrl,
          key,
        );
        insertTransition.run(key, current.status, to, patch.reason ?? null, now);
        return get(key) as Mutant;
      });
    },

    bumpAttempts(key: string): number {
      return inTransaction(() => {
        bumpStmt.run(new Date().toISOString(), key);
        const row = selectAttempts.get(key) as Row | undefined;
        if (row === undefined) {
          throw new Error(`unknown mutant: ${key}`);
        }
        return row.attempts as number;
      });
    },

    sendBack(key: string, reason: string): Mutant {
      return inTransaction(() => {
        const current = get(key);
        if (current === undefined) {
          throw new Error(`unknown mutant: ${key}`);
        }
        if (current.status !== "auditing") {
          throw new IllegalTransitionError(key, current.status, "hunting");
        }
        const now = new Date().toISOString();
        sendBackStmt.run(now, reason, key);
        insertTransition.run(key, "auditing", "hunting", reason, now);
        return get(key) as Mutant;
      });
    },

    sendBacks(key: string): number {
      return (selectSendBacks.get(key) as Row).n as number;
    },

    setPrUrl(key: string, prUrl: string): Mutant {
      return inTransaction(() => {
        const current = get(key);
        if (current === undefined) {
          throw new Error(`unknown mutant: ${key}`);
        }
        if (current.status !== "auditing") {
          throw new Error(`cannot set pr_url for mutant ${key}: status is ${current.status}, not auditing`);
        }
        setPrUrlStmt.run(prUrl, new Date().toISOString(), key);
        return get(key) as Mutant;
      });
    },

    nextUnfinished(): Mutant | undefined {
      const row = selectNext.get() as Row | undefined;
      return row === undefined ? undefined : toMutant(row);
    },

    all(): Mutant[] {
      return (selectAll.all() as Row[]).map(toMutant);
    },

    countByStatus(): Record<MutantStatus, number> {
      const counts = Object.fromEntries(MUTANT_STATUSES.map((s) => [s, 0])) as Record<MutantStatus, number>;
      for (const row of selectCounts.all() as Row[]) {
        counts[row.status as MutantStatus] = row.n as number;
      }
      return counts;
    },

    history(key: string): TransitionRecord[] {
      return (selectHistory.all(key) as Row[]).map((r) => ({
        mutantKey: r.mutant_key as string,
        from: r.from_status as MutantStatus,
        to: r.to_status as MutantStatus,
        reason: r.reason as string | null,
        at: r.at as string,
      }));
    },

    close(): void {
      db.close();
    },
  };
}
