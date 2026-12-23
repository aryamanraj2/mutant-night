import { existsSync, readFileSync } from "node:fs";
import { verifyFile } from "../log/runlog.ts";
import { MUTANT_STATUSES } from "../store/db.ts";
import type { Mutant, MutantStatus, Store } from "../store/db.ts";

export interface ReportMutant {
  key: string;
  short: string;
  file: string;
  line: number;
  column: number;
  mutatorName: string;
  replacement: string;
  status: MutantStatus;
  reason: string | null;
  prUrl: string | null;
  attempts: number;
}

export interface ReportData {
  generatedAt: string;
  target: { repo: string; file: string; commit: string } | null;
  window: { start: string | null; end: string | null };
  counts: Record<MutantStatus, number>;
  score: { before: number | null; after: number | null };
  scariest: (ReportMutant & { sentence: string; fixedAt: string | null }) | null;
  accepted: Array<ReportMutant & { at: string | null }>;
  rejections: Array<{ key: string; short: string; gate: number; reason: string; at: string }>;
  needsYou: ReportMutant[];
  night: {
    chaosKills: number;
    restarts: number;
    resumes: number;
    orphansKilled: number;
    repeatedSteps: number;
    sentBack: number;
    coached: number;
    lessons: number;
    merged: number;
    ended: string | null;
  };
  timeline: Array<{ ts: string; agent: string; type: string; message: string }>;
  log: { ok: boolean; events: number; head: string | null; error: string | null };
}

export interface ReportOptions {
  now?: () => Date;
  original?: (m: ReportMutant) => string | undefined;
}

export interface EventLine {
  ts: string;
  agent: string;
  type: string;
  message: string;
  data: Record<string, unknown>;
}

const SURVIVED_STRYKER: readonly MutantStatus[] = [
  "survived",
  "hunting",
  "auditing",
  "accepted",
  "rejected",
  "stuck",
];

// Pick order for the headline mutant: the best story first.
const SCARIEST_ORDER: readonly MutantStatus[] = ["accepted", "stuck", "rejected", "survived"];

export const END_TYPES: readonly string[] = [
  "watchdog.done",
  "watchdog.deadline",
  "watchdog.stopped",
  "watchdog.gave_up",
];

function parseEventLine(text: string): EventLine | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const e = value as Record<string, unknown>;
  if (typeof e.ts !== "string" || typeof e.type !== "string") {
    return undefined;
  }
  const data = e.data !== null && typeof e.data === "object" ? (e.data as Record<string, unknown>) : {};
  return {
    ts: e.ts,
    agent: typeof e.agent === "string" ? e.agent : "",
    type: e.type,
    message: typeof e.message === "string" ? e.message : "",
    data,
  };
}

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/** Reads the events file leniently: lines that are not events are skipped, never thrown on. */
export function readEvents(eventsFile: string): EventLine[] {
  const text = readText(eventsFile);
  const events: EventLine[] = [];
  for (const line of text === undefined ? [] : text.split("\n")) {
    const event = line.length > 0 ? parseEventLine(line) : undefined;
    if (event !== undefined) {
      events.push(event);
    }
  }
  return events;
}

export function checkLog(eventsFile: string): ReportData["log"] {
  if (!existsSync(eventsFile)) {
    return { ok: false, events: 0, head: null, error: "no events file" };
  }
  try {
    const result = verifyFile(eventsFile);
    if (result.ok) {
      return { ok: true, events: result.count, head: result.headHash, error: null };
    }
    return {
      ok: false,
      events: result.count,
      head: null,
      error: `line ${result.line}: ${result.reason}`,
    };
  } catch (err) {
    return { ok: false, events: 0, head: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function toReportMutant(m: Mutant): ReportMutant {
  return {
    key: m.key,
    short: m.key.slice(0, 8),
    file: m.file,
    line: m.line,
    column: m.column,
    mutatorName: m.mutatorName,
    replacement: m.replacement,
    status: m.status,
    reason: m.reason,
    prUrl: m.prUrl,
    attempts: m.attempts,
  };
}

function percent(numerator: number, denominator: number): number {
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function computeScore(counts: Record<MutantStatus, number>): ReportData["score"] {
  let survivedStryker = 0;
  for (const status of SURVIVED_STRYKER) {
    survivedStryker += counts[status];
  }
  const total = counts.killed + survivedStryker;
  if (total === 0) {
    return { before: null, after: null };
  }
  return {
    before: percent(counts.killed, total),
    after: percent(counts.killed + counts.accepted, total),
  };
}

function countByStatus(mutants: ReportMutant[]): Record<MutantStatus, number> {
  const counts = Object.fromEntries(MUTANT_STATUSES.map((s) => [s, 0])) as Record<MutantStatus, number>;
  for (const m of mutants) {
    counts[m.status] += 1;
  }
  return counts;
}

function byPosition(a: ReportMutant, b: ReportMutant): number {
  return a.line - b.line || a.column - b.column;
}

function pickScariest(mutants: ReportMutant[]): ReportMutant | undefined {
  for (const status of SCARIEST_ORDER) {
    const group = mutants.filter((m) => m.status === status).sort(byPosition);
    if (group.length > 0) {
      return group[0];
    }
  }
  return undefined;
}

/** Local `HH:MM`, as in night-shift.log. */
export function hhmm(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return ts;
  }
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

function describeChange(m: ReportMutant, original: string | undefined): string {
  if (original !== undefined) {
    return `replaced \`${original}\` on line ${m.line} of ${m.file} with \`${m.replacement}\``;
  }
  return `changed line ${m.line} of ${m.file} (${m.mutatorName} → \`${m.replacement}\`)`;
}

function closing(m: ReportMutant, fixedAt: string | null): string {
  if (m.status !== "accepted") {
    return "Nobody has caught it yet.";
  }
  if (fixedAt === null) {
    return "Tirion's new test catches it now.";
  }
  return `Tirion's new test catches it now (fixed at ${hhmm(fixedAt)}).`;
}

function buildSentence(m: ReportMutant, original: string | undefined, fixedAt: string | null): string {
  return `If anyone ${describeChange(m, original)}, every test would still have passed. ${closing(m, fixedAt)}`;
}

export function stringField(data: Record<string, unknown>, field: string): string | undefined {
  const value = data[field];
  return typeof value === "string" ? value : undefined;
}

/** ts of the first audit.accepted event per mutant key. */
function acceptedTimes(events: EventLine[]): Map<string, string> {
  const times = new Map<string, string>();
  for (const e of events) {
    const key = stringField(e.data, "key");
    if (e.type === "audit.accepted" && key !== undefined && !times.has(key)) {
      times.set(key, e.ts);
    }
  }
  return times;
}

function listRejections(events: EventLine[]): ReportData["rejections"] {
  const out: ReportData["rejections"] = [];
  for (const e of events) {
    if (e.type !== "audit.rejected") {
      continue;
    }
    const key = stringField(e.data, "key") ?? "";
    const gate = e.data.gate;
    out.push({
      key,
      short: key.slice(0, 8),
      gate: typeof gate === "number" ? gate : 0,
      reason: stringField(e.data, "reason") ?? e.message,
      at: e.ts,
    });
  }
  return out;
}

function countType(events: EventLine[], type: string): number {
  return events.filter((e) => e.type === type).length;
}

/** Events beyond the first per key, for the steps that must happen once per mutant. */
function countRepeatedSteps(events: EventLine[]): number {
  const seen = new Set<string>();
  let repeats = 0;
  for (const e of events) {
    const key = stringField(e.data, "key");
    if (e.type === "audit.sent_back") {
      seen.delete(`hunt.done:${key}`); // the next hunt of this key is a second try, not a repeat
    }
    if ((e.type !== "hunt.done" && e.type !== "audit.accepted") || key === undefined) {
      continue;
    }
    const id = `${e.type}:${key}`;
    if (seen.has(id)) {
      repeats += 1;
    }
    seen.add(id);
  }
  return repeats;
}

function lastEnd(events: EventLine[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    if (END_TYPES.includes(events[i].type)) {
      return events[i].type;
    }
  }
  return null;
}

function summarizeNight(events: EventLine[]): ReportData["night"] {
  return {
    chaosKills: countType(events, "chaos.kill"),
    restarts: countType(events, "crew.restarted"),
    resumes: countType(events, "crew.resumed"),
    orphansKilled: countType(events, "hunt.orphan_killed"),
    repeatedSteps: countRepeatedSteps(events),
    sentBack: countType(events, "audit.sent_back"),
    coached: countType(events, "coach.brief"),
    lessons: countType(events, "coach.lesson"),
    merged: events.filter((e) => e.type === "audit.accepted" && e.data.merged === true).length,
    ended: lastEnd(events),
  };
}

function buildScariest(
  mutants: ReportMutant[],
  times: Map<string, string>,
  opts: ReportOptions,
): ReportData["scariest"] {
  const pick = pickScariest(mutants);
  if (pick === undefined) {
    return null;
  }
  const fixedAt = pick.status === "accepted" ? (times.get(pick.key) ?? null) : null;
  return { ...pick, sentence: buildSentence(pick, opts.original?.(pick), fixedAt), fixedAt };
}

export function buildReport(store: Store, eventsFile: string, opts: ReportOptions = {}): ReportData {
  const now = opts.now ?? (() => new Date());
  const rows = store.all();
  const mutants = rows.map(toReportMutant);
  const events = readEvents(eventsFile);
  const times = acceptedTimes(events);
  const counts = countByStatus(mutants);
  return {
    generatedAt: now().toISOString(),
    target: rows.length === 0 ? null : { repo: rows[0].repo, file: rows[0].file, commit: rows[0].commit },
    window: {
      start: events.length === 0 ? null : events[0].ts,
      end: events.length === 0 ? null : events[events.length - 1].ts,
    },
    counts,
    score: computeScore(counts),
    scariest: buildScariest(mutants, times, opts),
    accepted: mutants
      .filter((m) => m.status === "accepted")
      .map((m) => ({ ...m, at: times.get(m.key) ?? null })),
    rejections: listRejections(events),
    needsYou: mutants.filter((m) => m.status === "stuck"),
    night: summarizeNight(events),
    timeline: events.map((e) => ({ ts: e.ts, agent: e.agent, type: e.type, message: e.message })),
    log: checkLog(eventsFile),
  };
}
