import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  truncateSync,
  writeSync,
} from "node:fs";
import path from "node:path";

export const GENESIS_HASH: string = "0".repeat(64);

export interface LogEvent {
  ts: string;
  agent: string;
  type: string;
  message: string;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // Code-unit order, not localeCompare: the hash must not depend on locale.
    for (const key of Object.keys(src).sort((a, b) => (a < b ? -1 : 1))) {
      out[key] = sortValue(src[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

export function eventHash(
  prevHash: string,
  e: Pick<LogEvent, "ts" | "agent" | "type" | "message" | "data">,
): string {
  const body = canonicalJson({
    ts: e.ts,
    agent: e.agent,
    type: e.type,
    message: e.message,
    data: e.data,
  });
  return createHash("sha256")
    .update(prevHash + body)
    .digest("hex");
}

export interface RunLog {
  append(
    agent: string,
    type: string,
    message: string,
    data?: Record<string, unknown>,
  ): LogEvent;
  headHash(): string;
  close(): void;
}

export interface RunLogOptions {
  now?: () => Date;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function appendDurable(file: string, text: string): void {
  const fd = openSync(file, "a");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Drops an unfinished last line. Returns the number of bytes removed. */
function dropTornTail(file: string): number {
  if (!existsSync(file)) {
    return 0;
  }
  const buf = readFileSync(file);
  if (buf.length === 0 || buf[buf.length - 1] === 0x0a) {
    return 0;
  }
  const keep = buf.lastIndexOf(0x0a) + 1;
  truncateSync(file, keep);
  return buf.length - keep;
}

function readHeadHash(file: string): string {
  if (!existsSync(file)) {
    return GENESIS_HASH;
  }
  const lines = readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return GENESIS_HASH;
  }
  const last = JSON.parse(lines[lines.length - 1]) as LogEvent;
  return last.hash;
}

export function openRunLog(dir: string, opts: RunLogOptions = {}): RunLog {
  const now = opts.now ?? (() => new Date());
  mkdirSync(dir, { recursive: true });
  const eventsFile = path.join(dir, "events.jsonl");
  const humanFile = path.join(dir, "night-shift.log");

  const dropped = dropTornTail(eventsFile);
  let head = readHeadHash(eventsFile);

  const append: RunLog["append"] = (agent, type, message, data = {}) => {
    const date = now();
    const base = { ts: date.toISOString(), agent, type, message, data };
    const hash = eventHash(head, base);
    const event: LogEvent = { ...base, prevHash: head, hash };
    appendDurable(eventsFile, JSON.stringify(event) + "\n");
    const line = `${pad2(date.getHours())}:${pad2(date.getMinutes())}  ${agent.padEnd(8)}  ${message}\n`;
    appendDurable(humanFile, line);
    head = hash;
    return event;
  };

  if (dropped > 0) {
    append(
      "system",
      "log.torn_tail_dropped",
      `dropped ${dropped} bytes of an unfinished log line`,
      { bytes: dropped },
    );
  }

  return {
    append,
    headHash: () => head,
    close: () => {
      // Every append is flushed and closed already; nothing is held open.
    },
  };
}

export type VerifyResult =
  | { ok: true; count: number; headHash: string }
  | { ok: false; count: number; line: number; reason: string };

export function verifyEvents(text: string): VerifyResult {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  let prev = GENESIS_HASH;
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const fail = (reason: string): VerifyResult => ({
      ok: false,
      count,
      line: i + 1,
      reason,
    });
    let event: LogEvent;
    try {
      event = JSON.parse(lines[i]) as LogEvent;
    } catch {
      return fail("invalid JSON");
    }
    if (event === null || typeof event !== "object") {
      return fail("invalid JSON");
    }
    if (event.prevHash !== prev) {
      return fail("prevHash mismatch");
    }
    if (event.hash !== eventHash(prev, event)) {
      return fail("hash mismatch");
    }
    prev = event.hash;
    count++;
  }
  return { ok: true, count, headHash: prev };
}

export function verifyFile(file: string): VerifyResult {
  return verifyEvents(readFileSync(file, "utf8"));
}
