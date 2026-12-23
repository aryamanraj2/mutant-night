import type { Light, Night } from "./night.ts";
import {
  clockAt, clockText, crashesBy, downAt, gridFor, heatAt, INTRO_S, makeReel, pourAt, sizeAt, spotOf, spring,
} from "./lights.ts";

// Browser code: the page inlines this file after lights.ts. It only turns the picture into attributes.

type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const WARM: Rgb = [255, 196, 112];
const AMBER: Rgb = [255, 171, 46];
const HOT_AMBER: Rgb = [255, 226, 176];
const DARK: Rgb = [48, 48, 52];
const GREY: Rgb = [150, 150, 156];

const RADIUS = 0.31;
const NOTCH = { width: 185, height: 32 };
/** Text shows up after the lights have gone past it: element id and second. */
const ARRIVALS: ReadonlyArray<readonly [string, number]> = [
  ["bar", 0.35], ["headline", 0.95], ["track", 1.1], ["tools", 1.2], ["readout", 1.3],
];

function mix(a: Rgb, b: Rgb, t: number): string {
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(" ")})`;
}

function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function startPanel(doc: Document, win: Window): void {
  const el = <T extends Element = HTMLElement>(id: string): T => doc.getElementById(id) as unknown as T;
  const night = JSON.parse(el("night-data").textContent ?? "") as Night;
  const reel = makeReel(night);
  const lights = night.lights;
  const panel = el("night");
  const shell = el("shell");
  const field = el<SVGSVGElement>("field");
  const slider = el<HTMLInputElement>("slider");
  const replay = el<HTMLButtonElement>("replay");
  const ring = el<SVGCircleElement>("ring");
  const tip = el("tip");
  const dots = Array.from(field.querySelectorAll<SVGElement>(".dot"));
  const buttons = Array.from(doc.querySelectorAll<HTMLButtonElement>("[data-show]"));
  const { rows, columns } = gridFor(lights.length);
  const steps: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -rows, ArrowRight: rows };
  const spots = lights.map((_, i) => spotOf(i, rows));
  const mouth = { x: columns / 2, y: -1.5 };
  const reach = spots.map((s) => Math.hypot(s.x - mouth.x, s.y - mouth.y));
  const farthest = Math.max(...reach, 1);
  const calm = win.matchMedia("(prefers-reduced-motion: reduce)");

  // The whole state. Everything on screen is drawn from these.
  let play = reel.duration;
  let since = Infinity;
  let running = false;
  let lastFrame = 0;
  let show: string | null = null;
  let picked = -1;
  let byTouch = false;
  const painted: string[] = [];

  function colour(i: number): string {
    const caught = lights[i].outcome === "caught";
    if (play < reel.litAt[i]) {
      const landed = unit((since - 0.55 - (reach[i] / farthest) * 0.5) / 0.6);
      return mix(GREY, DARK, show === "open" ? 0 : landed);
    }
    const heat = heatAt(reel.litAt[i], play);
    return caught ? mix(WHITE, WARM, heat) : mix(AMBER, HOT_AMBER, heat);
  }

  function paintDot(i: number, down: number): void {
    const lit = play >= reel.litAt[i];
    const out = pourAt(since, reach[i], farthest);
    const spot = spots[i];
    const hollow = lit ? down : 0;
    const hidden = since < INTRO_S && out < 0.04;
    const faded = show !== null && lights[i].outcome !== show;
    const attributes: Array<[string, string]> = [
      ["cx", (mouth.x + (spot.x - mouth.x) * out).toFixed(3)],
      ["cy", (mouth.y + (spot.y - mouth.y) * out).toFixed(3)],
      ["r", (RADIUS * sizeAt(out) * (1 + 0.35 * heatAt(reel.litAt[i], play)) * (picked === i ? 1.4 : 1)).toFixed(3)],
      ["fill", colour(i)],
      ["fill-opacity", (1 - hollow).toFixed(2)],
      ["stroke", colour(i)],
      ["stroke-opacity", (0.75 * hollow).toFixed(2)],
      ["opacity", hidden ? "0" : faded ? "0.14" : "1"],
    ];
    const key = attributes.join();
    if (painted[i] === key) {
      return;
    }
    painted[i] = key;
    const circle = dots[i].firstElementChild;
    for (const [name, value] of attributes) {
      circle?.setAttribute(name, value);
    }
  }

  function caption(): string {
    if (since < INTRO_S) {
      return `${lights.length.toLocaleString("en-GB")} bugs got past the old tests.`;
    }
    if (reel.pauses.length > 0 && play > reel.pauses[0].from && play < reel.pauses[0].to) {
      return "The crew was just killed.";
    }
    return `${caughtNow()} caught`;
  }

  function caughtNow(): number {
    return lights.filter((l, i) => l.outcome === "caught" && play >= reel.litAt[i]).length;
  }

  function paintText(): void {
    const time = clockText(clockAt(reel, play), night.timeZone);
    const done = play >= reel.duration;
    const { killed, back } = crashesBy(reel, play);
    el("clock").textContent = time;
    el("crashes").textContent = killed === 0 ? "" : `Killed ${killed}\u00d7, back ${back}\u00d7`;
    el("caption").textContent = done ? "" : caption();
    el("headline").classList.toggle("playing", !done);
    slider.value = String(play);
    slider.setAttribute("aria-valuetext", `${time}, ${caughtNow()} caught`);
    replay.textContent = running ? "Pause" : done ? "Replay" : "Play";
  }

  function paintShell(): void {
    if (since >= INTRO_S) {
      shell.removeAttribute("style");
    } else {
      const box = panel.getBoundingClientRect();
      const width = NOTCH.width + (box.width - NOTCH.width) * spring(since, 0.52, 0.78);
      const height = NOTCH.height + (box.height - NOTCH.height) * spring(since, 0.58, 0.8);
      shell.setAttribute("style", `width:${width.toFixed(1)}px;height:${height.toFixed(1)}px`);
    }
    for (const [id, from] of ARRIVALS) {
      el(id).style.opacity = since >= INTRO_S ? "" : unit((since - from) / 0.3).toFixed(2);
    }
  }

  function paint(): void {
    const down = downAt(reel, play);
    for (let i = 0; i < dots.length; i++) {
      paintDot(i, down);
    }
    paintShell();
    paintText();
  }

  function frame(now: number): void {
    if (!running) {
      return;
    }
    // A long gap means the tab was hidden: carry on from where it was instead of jumping.
    const step = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (since < INTRO_S) {
      since += step;
    } else {
      play = Math.min(reel.duration, play + step);
      running = play < reel.duration;
    }
    paint();
    if (!running) {
      showExample();
    }
    win.requestAnimationFrame(frame);
  }

  function run(): void {
    running = true;
    win.requestAnimationFrame((now) => {
      lastFrame = now;
      frame(now);
    });
  }

  function fromTheTop(): void {
    show = null;
    paintFilters();
    play = 0;
    since = 0;
    run();
  }

  function stopAt(second: number): void {
    running = false;
    since = Infinity;
    play = second;
    paint();
  }

  function paintFilters(): void {
    for (const b of buttons) {
      b.setAttribute("aria-pressed", String(b.dataset.show === show));
    }
  }

  function code(text: string, tag: "del" | "ins"): HTMLElement {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  }

  /** The night is over: stop on one white light, and let a pen note point at its link. A test that was sent back first has the most to show. */
  function showExample(): void {
    const linked = (l: Light): boolean => l.outcome === "caught" && l.pr?.startsWith("https://github.com/") === true;
    const story = new Set(night.sentBack.map((s) => s.key));
    const sentBack = lights.findIndex((l) => linked(l) && story.has(l.key));
    pick(sentBack === -1 ? lights.findIndex(linked) : sentBack, true);
  }

  function pick(i: number, example = false): void {
    if (lights[i] === undefined || (i === picked && !example)) {
      return;
    }
    picked = i;
    panel.classList.toggle("example", example);
    ring.setAttribute("cx", String(spots[i].x));
    ring.setAttribute("cy", String(spots[i].y));
    const { text, source, change: to, pr } = lights[i];
    const words = doc.createElement("p");
    words.textContent = `${text} `;
    if (pr?.startsWith("https://github.com/") === true) {
      const link = doc.createElement("a");
      link.href = pr;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Open it";
      words.append(link, ...(example ? [tip] : []));
    }
    const change = doc.createElement("p");
    change.className = "change";
    change.append(...(source === null ? [] : [code(source, "del"), " "]), code(to === "" ? "(nothing)" : to, "ins"));
    el("readout").replaceChildren(words, change);
    paint();
  }

  /** The nearest light, so nobody has to hit a five-pixel dot. */
  function lightAt(event: MouseEvent): number {
    const box = field.getBoundingClientRect();
    const column = Math.floor(((event.clientX - box.left) / box.width) * columns);
    const row = Math.floor(((event.clientY - box.top) / box.height) * rows);
    const inside = column >= 0 && column < columns && row >= 0 && row < rows;
    return inside ? Math.min(lights.length - 1, column * rows + row) : -1;
  }

  function onPointer(event: PointerEvent): void {
    byTouch = event.pointerType === "touch";
    pick(lightAt(event));
  }

  function onClick(event: MouseEvent): void {
    // A finger picks a light first. The link in the text below opens its pull request.
    const pr = lights[lightAt(event)]?.pr;
    const onLink = (event.target as Element).closest("a") !== null;
    if (byTouch) {
      event.preventDefault();
    } else if (!onLink && typeof pr === "string") {
      win.open(pr, "_blank", "noopener");
    }
  }

  function onKey(event: KeyboardEvent): void {
    const step = steps[event.key];
    const next = Math.max(0, picked) + (step ?? 0);
    if (step !== undefined && next >= 0 && next < dots.length) {
      event.preventDefault();
      dots[Math.max(0, picked)].setAttribute("tabindex", "-1");
      dots[next].setAttribute("tabindex", "0");
      dots[next].focus();
    }
  }

  dots.forEach((dot, i) => {
    // The text below says it all, so the browser's own tooltip would only get in the way.
    const title = dot.querySelector("title");
    dot.setAttribute("aria-label", title?.textContent ?? "");
    title?.remove();
    dot.setAttribute("tabindex", i === 0 ? "0" : "-1");
    dot.addEventListener("focus", () => pick(i));
  });
  field.addEventListener("pointermove", onPointer as EventListener);
  field.addEventListener("pointerdown", onPointer as EventListener);
  field.addEventListener("click", onClick as EventListener);
  field.addEventListener("keydown", onKey as EventListener);
  slider.max = String(reel.duration);
  slider.addEventListener("input", () => {
    // The last hair of the slider is the end of the night, whatever the rounding says.
    const second = Number(slider.value);
    stopAt(second > reel.duration - 0.05 ? reel.duration : second);
  });
  replay.addEventListener("click", () => {
    if (running) {
      stopAt(play);
    } else if (play >= reel.duration) {
      fromTheTop();
    } else {
      run();
    }
  });
  for (const b of buttons) {
    b.addEventListener("click", () => {
      show = show === b.dataset.show ? null : (b.dataset.show ?? null);
      paintFilters();
      stopAt(running ? reel.duration : play);
    });
  }
  panel.classList.add("live");
  if (calm.matches || lights.length === 0) {
    replay.hidden = true;
    stopAt(reel.duration);
    showExample();
  } else {
    fromTheTop();
  }
}
