import type { Light } from "../report/night.ts";
import { COOL_S, gridFor, spotOf } from "../report/lights.ts";
import type { Reel, Spot } from "../report/lights.ts";

// The pictures of the project page as pure functions. No DOM and no clock in here: site-client.ts draws them.

export type Rgb = readonly [number, number, number];

export interface Size {
  w: number;
  h: number;
}

/** One light, in CSS pixels. */
export interface Spark extends Spot {
  r: number;
  colour: Rgb;
  alpha: number;
  hollow: number;
}

/** A check the test has to pass: two bars that part. */
export interface Gate extends Spot {
  half: number;
  gap: number;
  passed: boolean;
  alpha: number;
}

export interface Picture {
  sparks: Spark[];
  gates: Gate[];
}

export interface Story {
  /** One per planted bug, in file order: did it get past the old tests? */
  past: boolean[];
  /** One per light: do the old tests run its line? */
  tested: boolean[];
  outcomes: Array<Light["outcome"]>;
  /** The light whose way through the checks is told. */
  chosen: number;
}

export const LIT: Rgb = [255, 255, 255];
export const JUST_LIT: Rgb = [255, 196, 112];
export const NEEDS_YOU: Rgb = [255, 171, 46];
export const UNLIT: Rgb = [48, 48, 52];
export const WAITING: Rgb = [128, 128, 135];

export const GATES = 6;
/** The check that sent the first test back. */
export const STOPPED_AT = 4;
/** The page's steps, in order. A scroll position is a number between them. */
export const STEPS = ["planted", "past", "tested", "chosen", "written", "stopped", "coached", "passed", "night"] as const;

const RADIUS = 0.31;
const PHONE_W = 640;
/** Where the stage keeps its picture, and how much of the height it may take. The words stand below. */
const MIDDLE = 0.37;
const TALL = 0.44;

/** 0 before `from`, 1 after `to`, and a soft start and stop between. */
export function ramp(x: number, from: number, to: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

export function blend(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function between(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** From one step to the next: things rest around each step and move in the middle. */
function leaving(step: number, at: number): number {
  return ramp(at, step + 0.3, step + 0.85);
}

export interface Layout {
  spots: Spot[];
  r: number;
}

/** `count` lights in file order, column by column, centred in the box. */
export function layOut(count: number, rows: number, box: { x: number; y: number; w: number; h: number }): Layout {
  const columns = Math.ceil(count / rows);
  const pitch = Math.min(box.w / columns, box.h / rows);
  const left = box.x - (columns * pitch) / 2;
  const top = box.y - (rows * pitch) / 2;
  const spots = Array.from({ length: count }, (_, i) => {
    const s = spotOf(i, rows);
    return { x: left + s.x * pitch, y: top + s.y * pitch };
  });
  return { spots, r: pitch * RADIUS };
}

/** The field of the report. On a phone it stands upright, as in the iPhone app. */
export function fieldOf(count: number, size: Size, middle: number, share: number): Layout {
  const phone = size.w < PHONE_W;
  const rows = phone ? Math.ceil(Math.sqrt(count)) : gridFor(count).rows;
  return layOut(count, rows, { x: size.w / 2, y: size.h * middle, w: Math.min(1000, size.w - 48), h: size.h * share });
}

function fileOf(count: number, size: Size): Layout {
  const w = Math.min(1240, size.w - 48);
  const h = size.h * TALL;
  return layOut(count, Math.max(1, Math.round(Math.sqrt((count * h) / w))), { x: size.w / 2, y: size.h * MIDDLE, w, h });
}

export function colourOf(outcome: Light["outcome"]): Rgb {
  if (outcome === "caught") {
    return LIT;
  }
  return outcome === "open" ? UNLIT : NEEDS_YOU;
}

interface Track {
  start: number;
  end: number;
  y: number;
  gates: number[];
}

export function trackOf(size: Size): Track {
  const w = Math.min(900, size.w - 56);
  const start = (size.w - w) / 2;
  const gates = Array.from({ length: GATES }, (_, i) => start + (w * (i + 1)) / (GATES + 1));
  return { start, end: start + w, y: size.h * MIDDLE, gates };
}

/** Where the chosen light is on its way through the checks. It bounces off check 4 the first time. */
export function walkerAt(at: number, size: Size, r: number): number {
  const track = trackOf(size);
  const wall = track.gates[STOPPED_AT - 1] - r - 5;
  if (at < 6) {
    const there = ramp(at, 4.3, 4.8);
    const bounce = Math.sin(Math.PI * Math.min(1, Math.max(0, (at - 4.8) / 0.18))) * 14;
    const back = leaving(5, at);
    return between(between(track.start, wall, there) - bounce, track.start, back);
  }
  return between(track.start, track.end, leaving(6, at));
}

function gatesAt(at: number, size: Size, walker: number): Gate[] {
  const track = trackOf(size);
  const alpha = leaving(3, at) * (1 - ramp(at, 7.2, 7.5));
  const half = size.w < PHONE_W ? 34 : 52;
  return track.gates.map((x, i) => {
    const shut = i === STOPPED_AT - 1 && at < 6;
    const opened = shut ? 0 : Math.min(1, Math.max(0, (walker - (x - 44)) / 26));
    return { x, y: track.y, half, gap: opened * half * 0.52, passed: !shut && walker > x, alpha };
  });
}

/** The bugs the old tests noticed: they come on with the file and leave first. */
function noticed(at: number, spot: Spot, r: number, share: number): Spark {
  const seen = ramp(at, -0.95 + share * 0.5, -0.6 + share * 0.5);
  const gone = ramp(at, 0.3 + share * 0.25, 0.5 + share * 0.25);
  return { ...spot, r: r * (1 - 0.5 * gone), colour: WAITING, alpha: seen * (1 - gone), hollow: 0 };
}

interface Places {
  file: Layout;
  field: Layout;
}

/** A bug that got past: from its place in the file to its place in the field, and in the end to its colour. */
function survivor(at: number, story: Story, i: number, from: Spot, places: Places, share: number): Spark {
  const to = places.field.spots[i];
  const gather = ramp(at, 0.5, 0.95);
  const hidden = story.tested[i] ? 0 : leaving(1, at) * 0.8;
  const away = ramp(at, 2.3, 2.65) * (1 - ramp(at, 7.4, 7.8));
  const lit = story.outcomes[i] === "open" ? 0 : ramp(at, 7.45 + share * 0.3, 7.6 + share * 0.3);
  const final = colourOf(story.outcomes[i]);
  const base = blend(WAITING, UNLIT, Math.max(hidden, ramp(at, 2.5, 3)));
  const heat = lit * (1 - ramp(at, 7.6 + share * 0.3, 7.7 + share * 0.3));
  return {
    x: between(from.x, to.x, gather),
    y: between(from.y, to.y, gather),
    r: between(places.file.r, places.field.r, gather) * (1 + 0.35 * heat),
    colour: blend(blend(base, final, lit), JUST_LIT, heat),
    alpha: ramp(at, -0.95 + share * 0.5, -0.6 + share * 0.5) * (1 - away),
    hollow: 0,
  };
}

/** The light that is followed. It is the only one on screen between steps 3 and 7. */
function chosenAt(at: number, rest: Spark, size: Size): Spark {
  const small = size.w < PHONE_W ? 9 : 12;
  const big = between(small * 2.2, small, leaving(3, at)); // close up while it is introduced
  const track = trackOf(size);
  const out = leaving(2, at);
  const home = ramp(at, 7.3, 7.8);
  const x = at < 4 ? between(size.w / 2, track.start, leaving(3, at)) : walkerAt(at, size, small);
  const caught = ramp(at, 6.75, 6.85);
  const heat = caught * (1 - ramp(at, 6.95, 7.2));
  return {
    x: between(between(rest.x, x, out), rest.x, home),
    y: between(between(rest.y, track.y, out), rest.y, home),
    r: between(between(rest.r, big, out), rest.r, home) * (1 + 0.35 * heat),
    colour: blend(blend(WAITING, LIT, caught), JUST_LIT, heat),
    alpha: ramp(at, -0.95, -0.4),
    hollow: 0,
  };
}

/** The whole picture for a scroll position. */
export function stageAt(at: number, story: Story, size: Size): Picture {
  const places = { file: fileOf(story.past.length, size), field: fieldOf(story.tested.length, size, MIDDLE, TALL) };
  const sparks: Spark[] = [];
  let chosen: Spark | undefined;
  let i = 0;
  story.past.forEach((past, k) => {
    const share = k / story.past.length;
    if (!past) {
      sparks.push(noticed(at, places.file.spots[k], places.file.r, share));
      return;
    }
    const spark = survivor(at, story, i, places.file.spots[k], places, share);
    if (i === story.chosen) {
      chosen = chosenAt(at, spark, size);
    } else {
      sparks.push(spark);
    }
    i += 1;
  });
  if (chosen !== undefined) {
    sparks.push(chosen); // last, so it is drawn on top
  }
  const walker = at < 4 ? -Infinity : (chosen?.x ?? 0);
  return { sparks: sparks.filter((s) => s.alpha > 0.01), gates: at > 3 && at < 7.5 ? gatesAt(at, size, walker) : [] };
}

export interface Copy {
  opacity: number;
  shift: number;
}

/** The words of a step: there while the picture rests, gone while it moves. */
export function copyAt(at: number, step: number, last: number): Copy {
  const before = step === 0 ? ramp(at, -0.6, -0.25) : ramp(at, step - 0.4, step - 0.12);
  const after = step === last ? 0 : ramp(at, step + 0.3, step + 0.55);
  return { opacity: before * (1 - after), shift: (1 - before) * 18 - after * 18 };
}

/** Seconds from the press until the crew dies, and how long the 31 real seconds take on the page. */
export const RUN_UP_S = 0.9;
export const DOWN_S = 2.6;

export interface Plug {
  clockMs: number;
  down: number;
  /** Seconds the crew has been dead, null while it lives. */
  dead: number | null;
  over: boolean;
}

/** One kill of the night, `since` seconds after the button was pressed. Before that, the moment just before it. */
export function plugAt(reel: Reel, kill: number, since: number | null): Plug {
  const { fromMs, toMs } = reel.pauses[kill];
  const start = kill === 0 ? reel.startMs : reel.pauses[kill - 1].toMs;
  if (since === null) {
    return { clockMs: start, down: 0, dead: null, over: false };
  }
  if (since < RUN_UP_S) {
    return { clockMs: between(start, fromMs, since / RUN_UP_S), down: 0, dead: null, over: false };
  }
  const t = since - RUN_UP_S;
  if (t >= DOWN_S) {
    return { clockMs: toMs, down: 0, dead: null, over: t >= DOWN_S + COOL_S };
  }
  const share = t / DOWN_S;
  const down = Math.min(1, t / 0.12, (DOWN_S - t) / 0.12);
  return { clockMs: between(fromMs, toMs, share), down, dead: ((toMs - fromMs) / 1000) * share, over: false };
}

/** The field at a time of the night. `warmMs` is how long, in night time, a new light stays warm. */
export function nightAt(lights: Light[], clockMs: number, down: number, warmMs: number, field: Layout): Spark[] {
  return lights.map((l, i) => {
    const age = l.at === null ? -1 : clockMs - Date.parse(l.at);
    const lit = age >= 0;
    const heat = lit && warmMs > 0 ? Math.max(0, 1 - age / warmMs) : 0;
    return {
      ...field.spots[i],
      r: field.r * (1 + 0.35 * heat),
      colour: lit ? blend(colourOf(l.outcome), JUST_LIT, heat) : UNLIT,
      alpha: 1,
      hollow: lit ? down : 0,
    };
  });
}

export const RECOUNT_S = 2.2;

/** The recount: the night as it ended, then the bugs its tests also catch come on from left to right. */
export function recountAt(night: Spark[], later: boolean[], since: number): { sparks: Spark[]; extra: number } {
  let extra = 0;
  const sparks = night.map((s, i) => {
    const age = since - (i / night.length) * RECOUNT_S;
    if (!later[i] || age < 0) {
      return s;
    }
    extra += 1;
    const heat = Math.max(0, 1 - age / COOL_S);
    return { ...s, r: s.r * (1 + 0.35 * heat), colour: blend(LIT, JUST_LIT, heat) };
  });
  return { sparks, extra };
}

/** The newest lights at a time of the night, oldest first, as the notch shows them. */
export function newestAt(lights: Light[], clockMs: number, count: number): Light[] {
  return lights
    .filter((l) => l.at !== null && Date.parse(l.at) <= clockMs)
    .sort((a, b) => Date.parse(a.at ?? "") - Date.parse(b.at ?? ""))
    .slice(-count);
}
