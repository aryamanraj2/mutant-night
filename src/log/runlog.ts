import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  truncateSync,
  writeFileSync,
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

/** One event as its line in night-shift.log. */
function readableLine(e: Pick<LogEvent, "ts" | "agent" | "message">): string {
  const date = new Date(e.ts);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}  ${e.agent.padEnd(8)}  ${e.message}\n`;
}

function appendDurable(file: string, data: string | Buffer): void {
  const fd = openSync(file, "a");
  try {
    writeFileSync(fd, data);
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

/** A line of events.jsonl as an event, or null when it is not one. */
function parseEvent(line: string): LogEvent | null {
  try {
    const value = JSON.parse(line) as LogEvent | null;
    return typeof value?.agent === "string" ? value : null;
  } catch {
    return null;
  }
}

function readEvents(file: string): Array<LogEvent | null> {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.length > 0)
    .map(parseEvent);
}

function headHashOf(events: Array<LogEvent | null>): string {
  const last = events.at(-1);
  if (last === undefined) {
    return GENESIS_HASH;
  }
  if (last === null) {
    throw new Error("the last line of events.jsonl is not an event");
  }
  return last.hash;
}

/** Appends what a crash kept out of night-shift.log. A log that differs in any other way is left alone. */
function repairReadableLog(file: string, events: Array<LogEvent | null>): void {
  if (!events.every((e): e is LogEvent => e !== null)) {
    return;
  }
  const expected = Buffer.from(events.map(readableLine).join(""));
  const actual = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
  if (actual.length < expected.length && expected.subarray(0, actual.length).equals(actual)) {
    appendDurable(file, expected.subarray(actual.length));
  }
}

export function openRunLog(dir: string, opts: RunLogOptions = {}): RunLog {
  const now = opts.now ?? (() => new Date());
  mkdirSync(dir, { recursive: true });
  const eventsFile = path.join(dir, "events.jsonl");
  const humanFile = path.join(dir, "night-shift.log");

  const dropped = dropTornTail(eventsFile);
  const events = readEvents(eventsFile);
  let head = headHashOf(events);
  repairReadableLog(humanFile, events);

  const append: RunLog["append"] = (agent, type, message, data = {}) => {
    const base = { ts: now().toISOString(), agent, type, message, data };
    const hash = eventHash(head, base);
    const event: LogEvent = { ...base, prevHash: head, hash };
    appendDurable(eventsFile, JSON.stringify(event) + "\n");
    appendDurable(humanFile, readableLine(event));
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
