import type { Night } from "./night.ts";

// The picture as a pure function of time. No DOM and no clock in here: the page inlines this file next to
// panel.ts, and apps/Lights/Sources/Lights/Reel.swift is the same maths for the Mac and the phone.

export const ROWS = 11;
/** Seconds the replay spends on the night itself, crashes aside. */
export const TRAVEL_S = 9;
/** The first crash is held long enough to read what happened, the others only long enough to see. */
export const FIRST_PAUSE_S = 1.4;
export const PAUSE_S = 0.28;
export const MAX_PAUSES_S = 7;
export const COOL_S = 0.4;
const FADE_S = 0.09;

export interface Pause {
  from: number;
  to: number;
  fromMs: number;
  toMs: number;
}

/** The night cut to a replay: play seconds on one side, clock time on the other. */
export interface Reel {
  duration: number;
  startMs: number;
  endMs: number;
  pauses: Pause[];
  /** Play second at which each light comes on, Infinity for the ones that never did. */
  litAt: number[];
}

function pauseLength(index: number, count: number): number {
  if (index === 0) {
    return FIRST_PAUSE_S;
  }
  return Math.min(PAUSE_S, (MAX_PAUSES_S - FIRST_PAUSE_S) / Math.max(1, count - 1));
}

/** Crashes as [down, back] in ms, in order and never overlapping. */
function downtimes(night: Night, endMs: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  night.crashes.forEach((c, i) => {
    const from = Date.parse(c.at);
    const next = night.crashes[i + 1];
    const limit = next === undefined ? endMs : Date.parse(next.at);
    const to = c.backAt === null ? limit : Math.min(limit, Date.parse(c.backAt));
    if (from < endMs && to >= from) {
      out.push([from, Math.min(to, endMs)]);
    }
  });
  return out;
}

export function makeReel(night: Night): Reel {
  const startMs = Date.parse(night.start ?? "") || 0;
  const endMs = Math.max(startMs, Date.parse(night.end ?? "") || 0);
  const down = downtimes(night, endMs);
  const awake = Math.max(1, endMs - startMs - down.reduce((sum, [a, b]) => sum + b - a, 0));
  const pauses: Pause[] = [];
  let play = 0;
  let at = startMs;
  down.forEach(([fromMs, toMs], i) => {
    const from = play + ((fromMs - at) / awake) * TRAVEL_S;
    const to = from + pauseLength(i, down.length);
    pauses.push({ from, to, fromMs, toMs });
    play = to;
    at = toMs;
  });
  const reel: Reel = { duration: play + ((endMs - at) / awake) * TRAVEL_S, startMs, endMs, pauses, litAt: [] };
  reel.litAt = night.lights.map((l) => (l.at === null ? Infinity : playAt(reel, Date.parse(l.at))));
  return reel;
}

/** The knots of the reel: play second and clock time, both rising. */
function knots(reel: Reel): Array<[number, number]> {
  return [
    [0, reel.startMs],
    ...reel.pauses.flatMap((p): Array<[number, number]> => [
      [p.from, p.fromMs],
      [p.to, p.toMs],
    ]),
    [reel.duration, reel.endMs],
  ];
}

function along(points: Array<[number, number]>, x: number): number {
  let [x0, y0] = points[0];
  for (const [x1, y1] of points) {
    if (x <= x1) {
      return x1 === x0 ? y1 : y0 + ((Math.max(x, x0) - x0) / (x1 - x0)) * (y1 - y0);
    }
    [x0, y0] = [x1, y1];
  }
  return y0;
}

export function clockAt(reel: Reel, play: number): number {
  return along(knots(reel), play);
}

export function playAt(reel: Reel, ms: number): number {
  return along(
    knots(reel).map(([p, t]): [number, number] => [t, p]),
    ms,
  );
}

/** 0 while the crew works, 1 while it is dead, with a short fade so nothing flashes. */
export function downAt(reel: Reel, play: number): number {
  for (const p of reel.pauses) {
    if (play > p.from && play < p.to) {
      return Math.min(1, (play - p.from) / FADE_S, (p.to - play) / FADE_S);
    }
  }
  return 0;
}

export function crashesBy(reel: Reel, play: number): { killed: number; back: number } {
  return {
    killed: reel.pauses.filter((p) => play > p.from).length,
    back: reel.pauses.filter((p) => play >= p.to).length,
  };
}

/** 1 the moment a light comes on, 0 once it has cooled. */
export function heatAt(litAt: number, play: number): number {
  return play < litAt ? 0 : Math.max(0, 1 - (play - litAt) / COOL_S);
}

/** SwiftUI's spring(response:dampingFraction:) as a function of time, from 0 to 1. */
export function spring(t: number, response: number, damping: number): number {
  if (t <= 0) {
    return 0;
  }
  if (t > 8 * response) {
    return 1; // long settled, and Infinity has no cosine
  }
  const w = (2 * Math.PI) / response;
  if (damping >= 1) {
    return 1 - Math.exp(-w * t) * (1 + w * t);
  }
  const wd = w * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-damping * w * t) * (Math.cos(wd * t) + ((damping * w) / wd) * Math.sin(wd * t));
}

export interface Spot {
  x: number;
  y: number;
}

/** Column by column, top to bottom, so the field reads like the file. One unit per light. */
export function spotOf(index: number): Spot {
  return { x: Math.floor(index / ROWS) + 0.5, y: (index % ROWS) + 0.5 };
}

export function columnsFor(lights: number): number {
  return Math.max(1, Math.ceil(lights / ROWS));
}

export const POUR_SPREAD_S = 0.5;
/** Seconds from opening until the last light has landed and the night starts to play. */
export const INTRO_S = 1.7;

/** How far a light has come out of the notch, 0 to 1. The near ones leave first. */
export function pourAt(since: number, distance: number, farthest: number): number {
  return spring(since - 0.12 - (distance / Math.max(1, farthest)) * POUR_SPREAD_S, 0.5, 0.86);
}

export interface Description {
  /** Where it is and what became of it. */
  text: string;
  from: string | null;
  to: string;
}

/** 24-hour HH:MM in the night's own zone, so the page reads the same wherever it is opened. */
export function clockText(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
}

function openText(status: string): string {
  if (status === "auditing") {
    return "A test was written, but its check had not finished when the night ended.";
  }
  if (status === "hunting") {
    return "The Hunter was still on it when the night ended.";
  }
  return status === "rejected" ? "Still open. The Auditor refused its test." : "Still open. The crew never got to it.";
}

function fateOf(light: Night["lights"][number], timeZone: string): string {
  if (light.outcome === "caught") {
    const pr = light.pr === null ? "" : `, pull request ${light.pr.split("/").at(-1)}`;
    return light.at === null ? `Caught${pr}.` : `Caught at ${clockText(Date.parse(light.at), timeZone)}${pr}.`;
  }
  if (light.outcome === "open") {
    return openText(light.status);
  }
  return light.why === "judged"
    ? "The Hunter says no test can catch this one. Please check."
    : "The hunt was stopped. Nobody has looked at this one yet.";
}

export function describe(light: Night["lights"][number], timeZone: string): Description {
  return {
    text: `Line ${light.line}. ${fateOf(light, timeZone)}`,
    from: light.source,
    to: light.change === "" ? "(nothing)" : light.change,
  };
}

/** The sentence the night ends on. */
export function lastLine(night: Night): string {
  const n = night.counts.caught;
  const bugs = `${n.toLocaleString("en-GB")} ${night.demo ? "practice " : ""}${n === 1 ? "bug" : "bugs"}`;
  return n === 0 ? "No bug was caught this time." : `${bugs} can't come back.`;
}
