// Preloaded with `node --import`, before the app. Numbers every save the process makes, appends it to the
// file in SWEEP_SAVES, and SIGKILLs the process right after save number SWEEP_CRASH_AT.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";

type Method = (this: unknown, ...args: unknown[]) => unknown;
type After = (self: unknown, args: unknown[], result: unknown) => void;

const savesFile = process.env.SWEEP_SAVES;
if (savesFile === undefined) {
  throw new Error("SWEEP_SAVES is not set");
}
const crashAt = Number(process.env.SWEEP_CRASH_AT ?? "0");

// The originals: the hook's own writes are not saves.
const writeOwn = fs.writeSync;
const savesFd = fs.openSync(savesFile, "a");

let count = 0;

function save(file: string, operation: string): void {
  count++;
  writeOwn(savesFd, `${count} ${file} ${operation}\n`);
  if (count === crashAt) {
    process.kill(process.pid, "SIGKILL");
  }
}

function wrap(target: object, name: string, after: After): void {
  const methods = target as Record<string, Method>;
  const original = methods[name];
  methods[name] = function (this: unknown, ...args: unknown[]): unknown {
    const result = original.apply(this, args);
    after(this, args, result);
    return result;
  };
}

const fdNames = new Map<number, string>();

function fileName(target: unknown): string {
  return typeof target === "number" ? (fdNames.get(target) ?? `fd${target}`) : path.basename(String(target));
}

// One of these may call another through the default export: only the outermost call is a save.
let depth = 0;

function countFileWrite(name: string, targetIndex: number): void {
  const methods = fs as unknown as Record<string, Method>;
  const original = methods[name];
  methods[name] = function (this: unknown, ...args: unknown[]): unknown {
    depth++;
    let result: unknown;
    try {
      result = original.apply(this, args);
    } finally {
      depth--;
    }
    const target = args[targetIndex];
    if (depth === 0 && target !== 1 && target !== 2) {
      save(fileName(target), name);
    }
    return result;
  };
}

wrap(fs, "openSync", (_self, args, fd) => {
  fdNames.set(fd as number, fileName(args[0]));
});
countFileWrite("writeSync", 0);
countFileWrite("writeFileSync", 0);
countFileWrite("appendFileSync", 0);
countFileWrite("renameSync", 1); // named after the file that now holds the data
countFileWrite("truncateSync", 0);
syncBuiltinESMExports();

const NOT_A_SAVE: ReadonlySet<string> = new Set(["BEGIN", "ROLLBACK", "PRAGMA", "SELECT"]);

function keyword(sql: string): string {
  const code = sql.replaceAll(/--[^\n]*/g, "").trimStart();
  return (/^[a-z]+/i.exec(code)?.[0] ?? "").toUpperCase();
}

function countSql(db: DatabaseSync, sql: string, method: string): void {
  const word = keyword(sql);
  if (db.isTransaction || NOT_A_SAVE.has(word)) {
    return;
  }
  const file = db.location();
  if (file !== null) {
    save(path.basename(file), `${method}:${word}`);
  }
}

const statements = new WeakMap<object, { db: DatabaseSync; sql: string }>();

wrap(DatabaseSync.prototype, "prepare", (self, args, statement) => {
  statements.set(statement as object, { db: self as DatabaseSync, sql: String(args[0]) });
});
wrap(DatabaseSync.prototype, "exec", (self, args) => {
  countSql(self as DatabaseSync, String(args[0]), "exec");
});
for (const method of ["run", "get", "all"]) {
  wrap(StatementSync.prototype, method, (self) => {
    const known = statements.get(self as object);
    if (known !== undefined) {
      countSql(known.db, known.sql, method);
    }
  });
}
