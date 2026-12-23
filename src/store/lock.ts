import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export interface RunLock {
  release(): void;
}

const SQLITE_BUSY = 5;

function isBusy(err: unknown): boolean {
  const code = err instanceof Error && "errcode" in err ? err.errcode : undefined;
  // The low byte is the primary result code; extended codes add detail above it.
  return typeof code === "number" && (code & 0xff) === SQLITE_BUSY;
}

/**
 * An exclusive lock on `file`, held by an open SQLite transaction. The operating system drops it when
 * the process dies in any way. Returns undefined when another holder still has it after `waitMs`.
 * The wait blocks the event loop. The journal mode stays the default: WAL would not lock.
 */
export function acquireLock(file: string, waitMs: number): RunLock | undefined {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = ${Math.trunc(waitMs)}`);
    db.exec("BEGIN EXCLUSIVE");
  } catch (err) {
    db.close();
    if (isBusy(err)) {
      return undefined;
    }
    throw err;
  }
  let held = true;
  return {
    release() {
      if (!held) {
        return;
      }
      held = false;
      db.exec("ROLLBACK");
      db.close();
    },
  };
}

/**
 * Whether a live process holds the lock right now. It only reads: somebody waiting for the lock is held
 * up for a moment at most, and never loses it.
 */
export function isLocked(file: string): boolean {
  if (!existsSync(file)) {
    return false;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 0");
    db.prepare("SELECT COUNT(*) FROM sqlite_schema").get();
    return false;
  } catch (err) {
    if (isBusy(err)) {
      return true;
    }
    throw err;
  } finally {
    db.close();
  }
}
