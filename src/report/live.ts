import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { isLocked } from "../store/lock.ts";
import { END_TYPES, readEvents, stringField } from "./data.ts";
import type { EventLine } from "./data.ts";
import { DEMO_REPO } from "./night.ts";
import type { Outcome } from "./night.ts";

export type Phase = "idle" | "working" | "down" | "over";

/** What the notch shows while a shift runs. The app draws it and decides nothing. */
export interface Live {
  phase: Phase;
  demo: boolean;
  /** When this shift started: the app opens the finished night once per shift. */
  shift: string | null;
  caught: number;
  needsYou: number;
  total: number;
  /** The newest lights, oldest first. */
  latest: Outcome[];
  crashes: number;
  downSince: string | null;
  /** Path of the finished night, once the shift is over and night.json is written. */
  night: string | null;
}

export const LATEST = 6;
/** A crew that has been gone this long is not coming back tonight. */
const FORGET_MS = 12 * 3_600_000;
/** Somebody closed the terminal. Until this has passed, they may be about to start it again. */
const STOPPED_MS = 15 * 60_000;
const CRASH_TYPES: readonly string[] = ["chaos.kill", "crew.restarted"];
const CREW_TYPES: readonly string[] = [...CRASH_TYPES, "crew.started", "crew.resumed"];

export interface LiveOptions {
  now?: () => number;
  crewAlive?: () => boolean;
}

function totalOf(events: EventLine[]): number {
  // The first handoff of the night names every surviving bug. Later ones follow a restart.
  const handoff = events.find((e) => e.type === "handoff" && typeof e.data.survived === "number");
  return typeof handoff?.data.survived === "number" ? handoff.data.survived : 0;
}

function finished(events: EventLine[]): Outcome[] {
  const seen = new Set<string>();
  const out: Outcome[] = [];
  for (const e of events) {
    const key = stringField(e.data, "key");
    if ((e.type === "audit.accepted" || e.type === "hunt.stuck") && key !== undefined && !seen.has(key)) {
      seen.add(key);
      out.push(e.type === "audit.accepted" ? "caught" : "needs-you");
    }
  }
  return out;
}

function nightFile(runsDir: string, endedAt: string): string | null {
  const file = path.resolve(runsDir, "night.json");
  // An older night.json in the same directory belongs to an earlier shift.
  return existsSync(file) && statSync(file).mtimeMs >= Date.parse(endedAt) ? file : null;
}

function isDemo(events: EventLine[]): boolean {
  const started = events.findLast((e) => e.type === "watchdog.started");
  const args = started?.data.crewArgs;
  return (Array.isArray(args) && args.includes("--seed-fake")) || events.some((e) => e.data.repo === DEMO_REPO);
}

/** Reads one run directory again and again. It remembers only when it first missed the crew. */
export function watchNight(runsDir: string, opts: LiveOptions = {}): () => Live {
  const now = opts.now ?? Date.now;
  const crewAlive = opts.crewAlive ?? (() => isLocked(path.join(runsDir, "crew.lock")));
  const eventsFile = path.join(runsDir, "events.jsonl");
  let misses = 0;
  let missedAt = 0;

  /** Undefined while the crew is alive, or missed only once: it lets go of its lock for a moment when it ends. */
  function downSince(events: EventLine[]): string | undefined {
    if (crewAlive()) {
      misses = 0;
      return undefined;
    }
    missedAt = misses === 0 ? now() : missedAt;
    misses += 1;
    if (misses < 2) {
      return undefined;
    }
    const newest = events.findLast((e) => CREW_TYPES.includes(e.type));
    const logged = newest !== undefined && CRASH_TYPES.includes(newest.type);
    return logged ? newest.ts : new Date(missedAt).toISOString();
  }

  return () => {
    const events = readEvents(eventsFile);
    const started = events.findLastIndex((e) => e.type === "watchdog.started");
    const ended = events.findLastIndex((e) => END_TYPES.includes(e.type));
    const lights = finished(events);
    const live: Live = {
      phase: "idle",
      demo: isDemo(events),
      shift: events.at(0)?.ts ?? null,
      caught: lights.filter((l) => l === "caught").length,
      needsYou: lights.filter((l) => l === "needs-you").length,
      total: totalOf(events),
      latest: lights.slice(-LATEST),
      crashes: events.filter((e) => CRASH_TYPES.includes(e.type)).length,
      downSince: null,
      night: null,
    };
    if (started < 0) {
      return live;
    }
    if (ended > started) {
      const { type, ts } = events[ended];
      if (type === "watchdog.stopped" && now() - Date.parse(ts) < STOPPED_MS) {
        return { ...live, phase: "down", downSince: ts };
      }
      return { ...live, phase: "over", night: nightFile(runsDir, ts) };
    }
    // Until the crew has shown up once in this shift, it is still on its way in, not dead.
    const arrived = events.slice(started).some((e) => CREW_TYPES.includes(e.type));
    const since = arrived ? downSince(events) : undefined;
    if (since === undefined) {
      return { ...live, phase: "working" };
    }
    const forgotten = now() - Date.parse(events.at(-1)?.ts ?? since) > FORGET_MS;
    return forgotten ? live : { ...live, phase: "down", downSince: since };
  };
}
