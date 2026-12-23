import { clockText, makeReel } from "../report/lights.ts";
import type { Reel } from "../report/lights.ts";
import type { Night } from "../report/night.ts";
import { copyAt, fieldOf, GATES, newestAt, nightAt, plugAt, RECOUNT_S, recountAt, RUN_UP_S, stageAt, STEPS } from "./scenes.ts";
import type { Gate, Picture, Rgb, Size, Spark, Story } from "./scenes.ts";

// Browser code: the page inlines this file after lights.ts and scenes.ts. It only puts their pictures on screen.

export interface Recount {
  caught: number;
  score: number;
  file: string;
  tested: string;
  later: string;
}

interface Notch {
  paint: (clockMs: number, dead: number | null) => unknown;
}

const NOTCH_LIGHTS = 6;
const FULL_TURN = 2 * Math.PI;
const GATE_NAMES = [
  ["Only", "test files"], ["No", "tricks"], ["Passes on", "the real code"],
  ["Fails with", "the bug in"], ["Old tests", "still pass"], ["SonarQube", "passes it"],
];

function css(colour: Rgb, alpha: number): string {
  return `rgb(${colour.map(Math.round).join(" ")} / ${alpha.toFixed(3)})`;
}

function flags(text: string): boolean[] {
  return Array.from(text, (c) => c === "1");
}

function drawSpark(ctx: CanvasRenderingContext2D, s: Spark): void {
  ctx.beginPath();
  ctx.arc(s.x, s.y, s.r, 0, FULL_TURN);
  if (s.hollow < 1) {
    ctx.fillStyle = css(s.colour, s.alpha * (1 - s.hollow));
    ctx.fill();
  }
  if (s.hollow > 0) {
    ctx.lineWidth = Math.max(1, s.r * 0.29);
    ctx.strokeStyle = css(s.colour, s.alpha * s.hollow * 0.75);
    ctx.stroke();
  }
}

function drawGate(ctx: CanvasRenderingContext2D, g: Gate, index: number, named: boolean): void {
  ctx.fillStyle = css(g.passed ? [255, 255, 255] : [98, 98, 104], g.alpha);
  ctx.fillRect(g.x - 1, g.y - g.half, 2, g.half - g.gap);
  ctx.fillRect(g.x - 1, g.y + g.gap, 2, g.half - g.gap);
  ctx.textAlign = "center";
  ctx.fillStyle = css(g.passed ? [255, 255, 255] : [160, 166, 175], g.alpha);
  ctx.font = "600 15px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
  ctx.fillText(String(index + 1), g.x, g.y - g.half - 16);
  const lines = named ? GATE_NAMES[index] : [];
  lines.forEach((line, i) => ctx.fillText(line, g.x, g.y + g.half + 28 + i * 20));
}

/** A canvas that keeps its pixels in step with its size on screen. */
function board(win: Window, canvas: HTMLCanvasElement): { size: () => Size; draw: (p: Picture) => void } {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const size = (): Size => ({ w: canvas.clientWidth, h: canvas.clientHeight });
  return {
    size,
    draw: ({ sparks, gates }) => {
      const { w, h } = size();
      const scale = Math.min(3, win.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      gates.forEach((g, i) => drawGate(ctx, g, i, w > 800 && gates.length === GATES));
      sparks.forEach((s) => drawSpark(ctx, s));
    },
  };
}

/** Calls `step` every frame until it says it is done. The result starts it again. */
function ticker(win: Window, step: (seconds: number) => boolean): () => void {
  let on = false;
  let last = 0;
  const frame = (now: number): void => {
    // A long gap means the tab was hidden: go on from there instead of jumping.
    const seconds = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    on = step(seconds);
    if (on) {
      win.requestAnimationFrame(frame);
    }
  };
  return () => {
    if (!on) {
      on = true;
      win.requestAnimationFrame((now) => {
        last = now;
        frame(now);
      });
    }
  };
}

function onSight(win: Window, target: Element, share: number, seen: (visible: boolean) => void): void {
  const Observer = (win as unknown as { IntersectionObserver: typeof IntersectionObserver }).IntersectionObserver;
  new Observer((entries) => seen(entries[entries.length - 1].isIntersecting), { threshold: share }).observe(target);
}

type Find = <T extends Element = HTMLElement>(id: string) => T;

/** The app in the notch: the newest lights on the left, the count on the right, a timer while the crew is dead. */
function startNotch(el: Find, night: Night): Notch {
  const ears = el("notch");
  const dots = Array.from(el("ear").children);
  const count = el("count");
  const clock = el("bar-clock");
  const caughtAt = night.lights.filter((l) => l.outcome === "caught" && l.at !== null).map((l) => Date.parse(l.at as string));
  let shown = "";
  return {
    paint: (clockMs, dead) => {
      // The page asks on every scroll, and mostly nothing has changed.
      const now = `${clockMs} ${dead === null ? "" : Math.floor(dead)}`;
      if (now === shown) {
        return;
      }
      shown = now;
      const newest = newestAt(night.lights, clockMs, NOTCH_LIGHTS);
      dots.forEach((dot, i) => {
        dot.setAttribute("class", newest[i]?.outcome ?? "open");
      });
      const caught = caughtAt.filter((at) => at <= clockMs).length;
      count.textContent = dead === null ? String(caught) : `0:${String(Math.floor(dead)).padStart(2, "0")}`;
      ears.classList.toggle("down", dead !== null);
      clock.textContent = clockText(clockMs, night.timeZone);
    },
  };
}

/** The part that follows the scroll bar: 2,023 bugs, 505 lights, one of them on its way through the checks. */
function startStage(win: Window, el: Find, story: Story): void {
  const stage = el("stage");
  const copies = Array.from(stage.querySelectorAll<HTMLElement>(".step"));
  const last = STEPS.length - 1;
  stage.classList.add("live");
  const picture = board(win, el<HTMLCanvasElement>("stage-canvas"));
  const target = (): number => {
    const box = stage.getBoundingClientRect();
    return Math.min(last, (-box.top / Math.max(1, box.height - win.innerHeight)) * (last + 0.35));
  };
  let at = target();
  const paint = (): void => {
    picture.draw(stageAt(at, story, picture.size()));
    copies.forEach((copy, i) => {
      const { opacity, shift } = copyAt(at, i, last);
      copy.style.opacity = opacity.toFixed(3);
      copy.style.transform = `translateY(${shift.toFixed(1)}px)`;
    });
  };
  const wake = ticker(win, (seconds) => {
    const to = target();
    at += (to - at) * (1 - Math.exp(-seconds * 22));
    const moving = Math.abs(to - at) > 0.0005;
    at = moving ? at : to;
    paint();
    return moving;
  });
  win.addEventListener("scroll", wake, { passive: true });
  win.addEventListener("resize", wake);
  paint();
}

/** Every press is the next real kill of the night. */
function startPlug(win: Window, el: Find, night: Night, reel: Reel, notch: Notch): () => void {
  const picture = board(win, el<HTMLCanvasElement>("plug-canvas"));
  const button = el<HTMLButtonElement>("kill");
  const status = el("plug-status");
  let kill = Math.floor(reel.pauses.length / 2);
  let since: number | null = null;
  const name = (ms: number): string => clockText(ms, night.timeZone);
  const say = (text: string): void => {
    if (status.textContent !== text) {
      status.textContent = text;
    }
  };
  const paint = (): boolean => {
    const now = plugAt(reel, kill, since);
    const { fromMs, toMs } = reel.pauses[kill];
    const start = plugAt(reel, kill, null).clockMs;
    const warm = since !== null && since < RUN_UP_S * 2 ? ((fromMs - start) / RUN_UP_S) * 0.4 : 0;
    const field = fieldOf(night.lights.length, picture.size(), 0.5, 1);
    picture.draw({ sparks: nightAt(night.lights, now.clockMs, now.down, now.dead === null ? warm : 0, field), gates: [] });
    notch.paint(now.clockMs, now.dead);
    if (now.dead !== null) {
      say(`${name(fromMs)}. The crew is dead. This is kill ${kill + 1} of ${reel.pauses.length}.`);
    } else if (now.clockMs === toMs && since !== null) {
      say(`Back after ${Math.round((toMs - fromMs) / 1000)} seconds. Every light is where it was.`);
    }
    return !now.over;
  };
  const wake = ticker(win, (seconds) => {
    since = (since ?? 0) + seconds;
    const more = paint();
    if (!more) {
      kill = (kill + 1) % reel.pauses.length;
      since = null;
    }
    return more;
  });
  button.addEventListener("click", () => {
    if (since === null) {
      since = 0;
      wake();
    }
  });
  win.addEventListener("resize", () => since === null && paint());
  return () => {
    if (since === null) {
      paint();
    }
  };
}

function startRecount(win: Window, el: Find, night: Night, reel: Reel, recount: Recount, calm: boolean): void {
  const picture = board(win, el<HTMLCanvasElement>("recount-canvas"));
  const later = flags(recount.later);
  const done = RECOUNT_S + 1;
  let since = calm ? done : 0;
  const paint = (): void => {
    const field = fieldOf(night.lights.length, picture.size(), 0.5, 1);
    const { sparks, extra } = recountAt(nightAt(night.lights, reel.endMs, 0, 0, field), later, since);
    picture.draw({ sparks, gates: [] });
    el("recount-count").textContent = String(night.counts.caught + extra);
  };
  const wake = ticker(win, (seconds) => {
    since = Math.min(done, since + seconds);
    paint();
    return since < done;
  });
  win.addEventListener("resize", paint);
  onSight(win, el("recount-canvas"), 0.6, (visible) => visible && since < done && wake());
  paint();
}

/** The two recordings play while they are on screen, unless somebody stopped them or prefers no motion. */
function startFilms(win: Window, el: Find, calm: boolean): void {
  const films = [el<HTMLVideoElement>("film-mac"), el<HTMLVideoElement>("film-phone")];
  const button = el<HTMLButtonElement>("films");
  let wanted = !calm;
  let visible = false;
  const apply = (): void => {
    button.textContent = wanted ? "Pause the recordings" : "Play the recordings";
    films.forEach((film) => {
      if (wanted && visible) {
        film.play().catch(() => undefined); // a browser may refuse, then the still picture stays
      } else {
        film.pause();
      }
    });
  };
  button.addEventListener("click", () => {
    wanted = !wanted;
    apply();
  });
  onSight(win, el("films-box"), 0.25, (seen) => {
    visible = seen;
    apply();
  });
  apply();
}

export function startSite(doc: Document, win: Window): void {
  const el: Find = <T extends Element>(id: string) => doc.getElementById(id) as unknown as T;
  const night = JSON.parse(el("night-data").textContent ?? "") as Night;
  const recount = JSON.parse(el("recount-data").textContent ?? "") as Recount;
  const reel = makeReel(night);
  const calm = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const notch = startNotch(el, night);
  const body = doc.body;
  body.classList.add("live");
  if (!calm) {
    startStage(win, el, {
      past: flags(recount.file),
      tested: flags(recount.tested),
      outcomes: night.lights.map((l) => l.outcome),
      chosen: night.lights.findIndex((l) => l.key === night.sentBack[0]?.key),
    });
  }
  let plugged = true;
  const showPlug = startPlug(win, el, night, reel, { paint: (ms, dead) => plugged && notch.paint(ms, dead) });
  startRecount(win, el, night, reel, recount, calm);
  startFilms(win, el, calm);
  const places = (): void => {
    body.classList.toggle("small", el("night").getBoundingClientRect().bottom < 40);
    body.classList.toggle("day", el("morning").getBoundingClientRect().top < 20);
    const plug = el("plug").getBoundingClientRect();
    plugged = plug.top < win.innerHeight * 0.6 && plug.bottom > win.innerHeight * 0.4;
    if (plugged) {
      showPlug();
    } else {
      notch.paint(reel.endMs, null);
    }
  };
  win.addEventListener("scroll", places, { passive: true });
  showPlug();
  places();
  el("notch").addEventListener("click", () => {
    if (el("replay").textContent === "Replay") {
      el<HTMLButtonElement>("replay").click();
    }
  });
  el("copy").addEventListener("click", () => {
    void win.navigator.clipboard.writeText(el("commands").textContent ?? "").then(() => {
      el("copy").textContent = "Copied";
    });
  });
}
