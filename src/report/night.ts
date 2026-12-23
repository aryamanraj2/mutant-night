import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Mutant, MutantStatus, Store } from "../store/db.ts";
import { MUTANT_STATUSES } from "../store/db.ts";
import { checkLog, computeScore, END_TYPES, readEvents, stringField } from "./data.ts";
import type { EventLine, ReportData } from "./data.ts";
import { machineZone } from "./time.ts";
import { lastLine, lightText } from "./words.ts";

/** What a light shows: caught is white, needs-you is amber, open stays dark. */
export type Outcome = "caught" | "needs-you" | "open";

export interface Light {
  key: string;
  line: number;
  column: number;
  /** The original code the mutant replaced, null when the target's source could not be read. */
  source: string | null;
  /** What the mutant put there instead. Empty when it deleted the code. */
  change: string;
  mutator: string;
  outcome: Outcome;
  status: MutantStatus;
  /** When the light came on. Null while the bug is open. */
  at: string | null;
  pr: string | null;
  reason: string | null;
  /** Why it needs a person: the Hunter argued that no test can catch it, or Tirion was stopped. */
  why: "judged" | "stopped" | null;
  /** Where it is and what became of it, in one or two sentences. */
  text: string;
}

export interface Crash {
  at: string;
  /** When the crew was working again. Null when it never got that far. */
  backAt: string | null;
  stage: string | null;
  /** Insomnia kills on purpose. Anything else is a real death, or somebody pulling the plug. */
  by: "insomnia" | "other";
}

export interface SentBack {
  key: string;
  line: number;
  pr: string | null;
  gate: number;
  reason: string;
  startedAt: string | null;
  at: string;
  advice: string | null;
  adviceAt: string | null;
  acceptedAt: string | null;
}

export interface CrossCheck {
  confirmed: number;
  knownRule: number;
  suspicious: number;
  notCheckable: number;
}

/** A catch somebody reproduced by hand, from best-catch.json. */
export interface BestCatch {
  key: string;
  removed: string;
  call: string;
  before: string;
  after: string;
  commit: string;
  originalTests: number;
  originalFailures: number;
  crewTestFailures: number;
}

export interface Night {
  version: 1;
  /** True for the practice crew: made-up bugs, so nothing here is a result. */
  demo: boolean;
  generatedAt: string;
  timeZone: string;
  target: { repo: string; file: string; commit: string } | null;
  start: string | null;
  end: string | null;
  /** The sentence the night ends on. */
  lastLine: string;
  lights: Light[];
  crashes: Crash[];
  counts: {
    planted: number;
    lights: number;
    caught: number;
    needsYou: number;
    judged: number;
    stopped: number;
    open: number;
    inProgress: number;
    neverStarted: number;
    rejected: number;
  };
  score: ReportData["score"];
  sentBack: SentBack[];
  acceptedTwice: number;
  crossCheck: CrossCheck | null;
  bestCatch: BestCatch | null;
  /** When the crew wrote its own report, if it did. A later page says so. */
  firstReportAt: string | null;
  log: ReportData["log"];
}

export interface NightOptions {
  now?: () => Date;
  timeZone?: string;
  original?: (key: string) => string | undefined;
}

export const DEMO_REPO = "fake/repo";

const NOT_A_LIGHT: readonly MutantStatus[] = ["queued", "tested", "killed"];
const MAX_CODE_CHARS = 240;

function shortCode(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= MAX_CODE_CHARS ? clean : `${clean.slice(0, MAX_CODE_CHARS - 1).trimEnd()}…`;
}

function outcomeOf(status: MutantStatus): Outcome {
  if (status === "accepted") {
    return "caught";
  }
  return status === "stuck" ? "needs-you" : "open";
}

function whyStuck(m: Mutant): Light["why"] {
  if (m.status !== "stuck") {
    return null;
  }
  return m.reason?.startsWith("equivalent:") === true ? "judged" : "stopped";
}

/** The first event of a type per mutant key. */
function firstByKey(events: EventLine[], type: string): Map<string, EventLine> {
  const found = new Map<string, EventLine>();
  for (const e of events) {
    const key = stringField(e.data, "key");
    if (e.type === type && key !== undefined && !found.has(key)) {
      found.set(key, e);
    }
  }
  return found;
}

function toLight(m: Mutant, at: string | null, original: string | undefined, timeZone: string): Light {
  const light = {
    key: m.key,
    line: m.line,
    column: m.column,
    source: original === undefined ? null : shortCode(original),
    change: shortCode(m.replacement),
    mutator: m.mutatorName,
    outcome: outcomeOf(m.status),
    status: m.status,
    at,
    pr: m.prUrl,
    reason: m.reason?.replace(/^equivalent:\s*/, "") ?? null,
    why: whyStuck(m),
  };
  return { ...light, text: lightText(light, timeZone) };
}

function toLights(rows: Mutant[], events: EventLine[], timeZone: string, opts: NightOptions): Light[] {
  const accepted = firstByKey(events, "audit.accepted");
  const stuck = firstByKey(events, "hunt.stuck");
  return rows
    .filter((m) => !NOT_A_LIGHT.includes(m.status))
    .map((m) => {
      const outcome = outcomeOf(m.status);
      const event = outcome === "caught" ? accepted.get(m.key) : stuck.get(m.key);
      return toLight(m, outcome === "open" ? null : (event?.ts ?? m.updatedAt), opts.original?.(m.key), timeZone);
    });
}

const FINISHED_TYPES = ["watchdog.done", "watchdog.deadline"];

/**
 * Where a crash starts: a kill, a death the watchdog saw, or a second watchdog after the first one
 * died or was stopped. A second one after a finished shift is a new shift, not a crash.
 */
function crashStart(events: EventLine[], i: number): Pick<Crash, "at" | "by"> | undefined {
  const e = events[i];
  if (e.type === "chaos.kill") {
    return { at: e.ts, by: "insomnia" };
  }
  if (e.type === "crew.restarted") {
    return { at: e.ts, by: "other" };
  }
  if (e.type !== "watchdog.started") {
    return undefined;
  }
  const before = events.slice(0, i).findLast((x) => x.type === "watchdog.started" || END_TYPES.includes(x.type));
  if (before === undefined || FINISHED_TYPES.includes(before.type)) {
    return undefined;
  }
  return { at: before.type === "watchdog.started" ? events[i - 1].ts : before.ts, by: "other" };
}

function toCrashes(events: EventLine[]): Crash[] {
  const crashes: Crash[] = [];
  for (let i = 0; i < events.length; i++) {
    const start = crashStart(events, i);
    const open = crashes.at(-1);
    if (start !== undefined) {
      crashes.push({ ...start, backAt: null, stage: null });
    } else if (events[i].type === "crew.resumed" && open !== undefined && open.backAt === null) {
      open.backAt = events[i].ts;
      open.stage = stringField(events[i].data, "stage") ?? null;
    }
  }
  return crashes;
}

function toSentBack(rows: Mutant[], events: EventLine[]): SentBack[] {
  const byKey = new Map(rows.map((m) => [m.key, m]));
  const started = firstByKey(events, "unit.started");
  const advice = firstByKey(events, "coach.brief");
  const accepted = firstByKey(events, "audit.accepted");
  const out: SentBack[] = [];
  for (const [key, e] of firstByKey(events, "audit.sent_back")) {
    const m = byKey.get(key);
    const brief = advice.get(key);
    out.push({
      key,
      line: m?.line ?? 0,
      pr: m?.prUrl ?? null,
      gate: typeof e.data.gate === "number" ? e.data.gate : 0,
      reason: (stringField(e.data, "reason") ?? e.message).replace(/^gate \d+:\s*/, ""),
      startedAt: started.get(key)?.ts ?? null,
      at: e.ts,
      advice: brief === undefined ? null : (stringField(brief.data, "brief") ?? null),
      adviceAt: brief?.ts ?? null,
      acceptedAt: accepted.get(key)?.ts ?? null,
    });
  }
  return out;
}

function acceptedTwice(events: EventLine[]): number {
  const keys = events.filter((e) => e.type === "audit.accepted").map((e) => stringField(e.data, "key"));
  return keys.length - new Set(keys).size;
}

function countLights(rows: Mutant[], lights: Light[]): Night["counts"] {
  const has = (test: (l: Light) => boolean): number => lights.filter(test).length;
  return {
    planted: rows.filter((m) => m.status === "killed").length + lights.length,
    lights: lights.length,
    caught: has((l) => l.outcome === "caught"),
    needsYou: has((l) => l.outcome === "needs-you"),
    judged: has((l) => l.why === "judged"),
    stopped: has((l) => l.why === "stopped"),
    open: has((l) => l.outcome === "open"),
    inProgress: has((l) => l.status === "hunting" || l.status === "auditing"),
    neverStarted: has((l) => l.status === "survived"),
    rejected: has((l) => l.status === "rejected"),
  };
}

function readOptional(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

function countAfter(text: string, label: string): number | undefined {
  const line = text.split("\n").find((l) => l.startsWith(label));
  const n = Number(line?.slice(line.lastIndexOf(":") + 1));
  return line === undefined || !Number.isInteger(n) ? undefined : n;
}

/** The totals at the top of cross-examination.txt. Null when the file is missing or not in that form. */
export function parseCrossCheck(text: string | undefined): CrossCheck | null {
  const totals = (text ?? "").split("\n").slice(0, 12).join("\n");
  const confirmed = countAfter(totals, "confirmed");
  const knownRule = countAfter(totals, "differs by a known rule");
  const suspicious = countAfter(totals, "may lock in a bug");
  const notCheckable = countAfter(totals, "not checkable");
  if (confirmed === undefined || knownRule === undefined || suspicious === undefined || notCheckable === undefined) {
    return null;
  }
  return { confirmed, knownRule, suspicious, notCheckable };
}

const CATCH_TEXTS = ["key", "removed", "call", "before", "after", "commit"] as const;
const CATCH_NUMBERS = ["originalTests", "originalFailures", "crewTestFailures"] as const;

/** Null unless every field is there and the key is one of the caught lights. */
export function parseBestCatch(text: string | undefined, lights: Light[]): BestCatch | null {
  if (text === undefined) {
    return null;
  }
  let value: Record<string, unknown>;
  try {
    value = Object(JSON.parse(text));
  } catch {
    return null;
  }
  const complete =
    CATCH_TEXTS.every((f) => typeof value[f] === "string") && CATCH_NUMBERS.every((f) => typeof value[f] === "number");
  const caught = lights.some((l) => l.key === value.key && l.outcome === "caught");
  return complete && caught ? (value as unknown as BestCatch) : null;
}

function statusCounts(rows: Mutant[]): Record<MutantStatus, number> {
  const counts = Object.fromEntries(MUTANT_STATUSES.map((s) => [s, 0])) as Record<MutantStatus, number>;
  for (const m of rows) {
    counts[m.status] += 1;
  }
  return counts;
}

/** Everything the page, the notch and the phone draw. They all read this one object, so their numbers cannot differ. */
export function buildNight(store: Store, runsDir: string, opts: NightOptions = {}): Night {
  const eventsFile = path.join(runsDir, "events.jsonl");
  const events = readEvents(eventsFile);
  const rows = store.all();
  const timeZone = opts.timeZone ?? machineZone();
  const lights = toLights(rows, events, timeZone, opts);
  const counts = countLights(rows, lights);
  const end = events.findLast((e) => END_TYPES.includes(e.type)) ?? events.at(-1);
  const first = rows.at(0);
  const demo = first?.repo === DEMO_REPO;
  return {
    version: 1,
    demo,
    generatedAt: (opts.now?.() ?? new Date()).toISOString(),
    timeZone,
    target: first === undefined ? null : { repo: first.repo, file: first.file, commit: first.commit },
    start: events.at(0)?.ts ?? null,
    end: end?.ts ?? null,
    lastLine: lastLine(counts.caught, demo),
    lights,
    crashes: toCrashes(events),
    counts,
    score: computeScore(statusCounts(rows)),
    sentBack: toSentBack(rows, events),
    acceptedTwice: acceptedTwice(events),
    crossCheck: parseCrossCheck(readOptional(path.join(runsDir, "cross-examination.txt"))),
    bestCatch: parseBestCatch(readOptional(path.join(runsDir, "best-catch.json")), lights),
    firstReportAt: events.find((e) => e.type === "report.written")?.ts ?? null,
    log: checkLog(eventsFile),
  };
}
