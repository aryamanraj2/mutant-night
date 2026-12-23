import assert from "node:assert/strict";
import { test } from "node:test";
import { INTRO_S, makeReel, spotOf } from "../src/report/lights.ts";
import type { Night } from "../src/report/night.ts";
import { startPanel } from "../src/report/panel-client.ts";
import { night } from "./fixtures/night.ts";

type Listener = (event: Record<string, unknown>) => void;

/** Just enough of an element for the panel: attributes, children, listeners. */
class El {
  tag: string;
  attributes = new Map<string, string>();
  children: Array<El | string> = [];
  listeners = new Map<string, Listener>();
  classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  value = "0";
  max = "0";
  hidden = false;
  className = "";
  removed = false;
  href = "";
  doc: { active: El | undefined };

  constructor(tag: string, doc: { active: El | undefined }) {
    this.tag = tag;
    this.doc = doc;
  }
  get textContent(): string {
    return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }
  set textContent(value: string) {
    this.children = [value];
  }
  get firstElementChild(): El {
    return this.children[0] as El;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  get(name: string): string | undefined {
    return this.attributes.get(name);
  }
  append(...nodes: Array<El | string>): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Array<El | string>): void {
    this.children = nodes;
  }
  remove(): void {
    this.removed = true;
  }
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, fn);
  }
  fire(type: string, event: Record<string, unknown> = {}): void {
    this.listeners.get(type)?.(event);
  }
  focus(): void {
    this.doc.active = this;
    this.fire("focus");
  }
  closest(): El | null {
    return this.tag === "a" ? this : null;
  }
  querySelector(): El {
    return this.children[1] as El;
  }
  querySelectorAll(): El[] {
    return this.children as El[];
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 1200, height: 200 }; // 100 px a light, 12 columns by 2 rows
  }
}

function open(n: Night, calm = false) {
  const doc = { active: undefined as El | undefined };
  const byId = new Map<string, El>();
  const el = (id: string): El => {
    const found = byId.get(id) ?? new El("div", doc);
    byId.set(id, found);
    return found;
  };
  el("night-data").textContent = JSON.stringify(n);
  const dots = n.lights.map((l) => {
    const dot = new El(l.pr === null ? "g" : "a", doc);
    const title = new El("title", doc);
    title.textContent = `line ${l.line}`;
    dot.append(new El("circle", doc), title);
    return dot;
  });
  el("field").append(...dots);
  const filters = ["caught", "needs-you", "open"].map((name) => {
    const b = new El("button", doc);
    b.dataset.show = name;
    return b;
  });
  const frames: Array<(now: number) => void> = [];
  const opened: string[] = [];
  let now = 0;
  startPanel(
    {
      getElementById: el,
      querySelectorAll: () => filters,
      createElement: (tag: string) => new El(tag, doc),
    } as unknown as Document,
    {
      matchMedia: () => ({ matches: calm }),
      requestAnimationFrame: (fn: (now: number) => void) => frames.push(fn),
      open: (url: string) => opened.push(url),
    } as unknown as Window,
  );
  /** Runs the animation for some seconds at 50 frames a second. */
  const run = (seconds: number): void => {
    for (let i = 0; i < seconds * 50; i++) {
      now += 20;
      frames.shift()?.(now);
    }
  };
  const circle = (i: number): El => dots[i].firstElementChild;
  const slide = (play: number): void => {
    el("slider").value = String(play);
    el("slider").fire("input");
  };
  return { el, dots, circle, filters, frames, opened, run, slide, doc };
}

test("it opens from the notch, pours, plays the night and stops on the last line", () => {
  const n = night();
  const p = open(n);
  p.run(0.1);
  assert.equal(p.circle(0).get("opacity"), "0");
  const width = Number(/^width:([\d.]+)px/.exec(p.el("shell").get("style") ?? "")?.[1]);
  assert.ok(width > 185 && width < 600, `${width} px wide after a tenth of a second`);
  assert.equal(p.el("caption").textContent, "14 bugs got past the old tests.");
  assert.equal(p.el("replay").textContent, "Pause");
  assert.ok(p.el("headline").classes.has("playing"));
  p.run(INTRO_S);
  assert.equal(p.el("shell").get("style"), undefined);
  assert.equal(p.circle(0).get("cx"), "0.500");
  p.run(makeReel(n).duration + 1);
  assert.equal(p.el("clock").textContent, "06:00");
  assert.equal(p.el("crashes").textContent, "Killed 2×, back 2×");
  assert.equal(p.el("caption").textContent, "");
  assert.equal(p.el("replay").textContent, "Replay");
  assert.ok(!p.el("headline").classes.has("playing"));
  assert.equal(p.frames.length, 0);
  assert.equal(p.circle(0).get("fill"), "rgb(255 255 255)");
  assert.equal(p.circle(4).get("fill"), "rgb(255 171 46)");
  assert.equal(p.circle(13).get("fill"), "rgb(48 48 52)");
});

test("a crash turns lit dots into outlines, and they come back exactly as they were", () => {
  const n = night();
  const reel = makeReel(n);
  const p = open(n);
  p.slide(reel.pauses[0].from - 0.01);
  const before = [...p.circle(0).attributes];
  assert.equal(p.circle(0).get("fill-opacity"), "1.00");
  p.slide((reel.pauses[0].from + reel.pauses[0].to) / 2);
  assert.equal(p.circle(0).get("fill-opacity"), "0.00");
  assert.equal(p.circle(0).get("stroke-opacity"), "0.75");
  assert.equal(p.circle(13).get("fill-opacity"), "1.00");
  assert.equal(p.el("caption").textContent, "The crew was just killed.");
  assert.equal(p.el("crashes").textContent, "Killed 1×, back 0×");
  p.slide(reel.pauses[0].to);
  const cooled = (list: Array<[string, string]>) => list.filter(([name]) => name !== "r" && !name.startsWith("fill") && !name.startsWith("stroke"));
  assert.deepEqual(cooled([...p.circle(0).attributes]), cooled(before));
  assert.equal(p.circle(0).get("fill-opacity"), "1.00");
  p.slide(0);
  assert.equal(p.el("crashes").textContent, "");
  assert.equal(p.el("slider").get("aria-valuetext"), "00:00, 0 caught");
});

test("pause, play on, and replay from the top", () => {
  const n = night();
  const p = open(n);
  p.run(4);
  p.el("replay").fire("click");
  const held = p.el("slider").value;
  assert.equal(p.el("replay").textContent, "Play");
  p.run(1);
  assert.equal(p.el("slider").value, held);
  p.el("replay").fire("click");
  p.run(1);
  assert.ok(Number(p.el("slider").value) > Number(held));
  p.slide(makeReel(n).duration - 0.001);
  assert.equal(p.el("replay").textContent, "Replay");
  p.el("replay").fire("click");
  p.run(0.2);
  assert.equal(p.el("clock").textContent, "00:00");
});

test("a filter ends the replay, fades the others, and lets go on a second press", () => {
  const p = open(night());
  p.run(0.5);
  p.filters[1].fire("click");
  assert.equal(p.filters[1].get("aria-pressed"), "true");
  assert.equal(p.el("clock").textContent, "06:00");
  assert.equal(p.circle(0).get("opacity"), "0.14");
  assert.equal(p.circle(4).get("opacity"), "1");
  p.filters[2].fire("click");
  assert.equal(p.filters[1].get("aria-pressed"), "false");
  assert.equal(p.circle(13).get("fill"), "rgb(150 150 156)");
  p.filters[2].fire("click");
  assert.equal(p.circle(0).get("opacity"), "1");
});

test("a mouse picks the nearest light and a click opens its pull request", () => {
  const p = open(night(), true);
  const over = (i: number, extra = {}) => ({ clientX: Math.floor(i / 2) * 100 + 50, clientY: (i % 2) * 100 + 50, pointerType: "mouse", target: new El("svg", p.doc), preventDefault: () => {}, ...extra });
  p.el("field").fire("pointermove", over(0));
  assert.match(p.el("readout").textContent, /^Line 1\. Caught at 00:30, pull request 1\. Open ita && b a \|\| b$/);
  p.el("field").fire("click", over(0));
  assert.deepEqual(p.opened, ["https://github.com/me/target/pull/1"]);
  // On the link itself the browser does the opening, and a light without a pull request opens nothing.
  p.el("field").fire("click", over(0, { target: new El("a", p.doc) }));
  p.el("field").fire("click", over(3));
  assert.equal(p.opened.length, 1);
  p.el("field").fire("pointermove", over(3));
  assert.ok(!p.el("readout").textContent.includes("Open it"));
  p.el("field").fire("pointermove", { ...over(0), clientY: -40 });
  assert.match(p.el("readout").textContent, /^Line 4/);
});

test("a finger picks first and never leaves the page by accident", () => {
  const p = open(night(), true);
  let stopped = 0;
  const tap = { clientX: 40, clientY: 50, pointerType: "touch", target: new El("a", p.doc), preventDefault: () => stopped++ };
  p.el("field").fire("pointerdown", tap);
  p.el("field").fire("click", tap);
  assert.equal(stopped, 1);
  assert.deepEqual(p.opened, []);
  assert.match(p.el("readout").textContent, /^Line 1\./);
});

test("arrow keys walk the field and stop at its edges", () => {
  const p = open(night(), true);
  const press = (key: string) => p.el("field").fire("keydown", { key, preventDefault: () => {} });
  assert.equal(p.dots[0].get("tabindex"), "0");
  assert.equal(p.dots[0].get("aria-label"), "line 1");
  press("ArrowUp");
  assert.equal(p.doc.active, undefined);
  press("ArrowDown");
  assert.equal(p.doc.active, p.dots[1]);
  press("ArrowRight");
  assert.equal(p.doc.active, p.dots[3]);
  assert.equal(p.dots[1].get("tabindex"), "-1");
  assert.equal(p.dots[3].get("tabindex"), "0");
  for (let i = 0; i < 9; i++) {
    press("ArrowRight");
  }
  press("x");
  assert.equal(p.doc.active, p.dots[13]);
  press("ArrowLeft");
  assert.equal(p.doc.active, p.dots[11]);
});

test("when the night is over it stops on one white light, and a note points at its link until another is picked", () => {
  const n = night();
  const linked = n.lights.findIndex((l) => l.outcome === "caught" && l.pr !== null);
  const p = open(n);
  p.run(INTRO_S);
  assert.ok(!p.el("night").classes.has("example"));
  p.run(makeReel(n).duration + 1);
  const words = p.el("readout").children[0] as El;
  assert.ok(p.el("night").classes.has("example"));
  assert.ok(words.textContent.startsWith(n.lights[linked].text));
  assert.equal(words.children.at(-1), p.el("tip"));
  assert.equal((words.children.at(-2) as El).href, n.lights[linked].pr);
  assert.equal(p.el("ring").get("cx"), String(spotOf(linked, 2).x));
  p.dots[4].focus();
  assert.ok(!p.el("night").classes.has("example"));
  assert.ok(!(p.el("readout").children[0] as El).children.includes(p.el("tip")));
});

test("the example is a test that was sent back first, when there is one", () => {
  const n = night();
  const last = n.lights.findLastIndex((l) => l.outcome === "caught" && l.pr !== null);
  n.sentBack = [{ key: n.lights[last].key }] as Night["sentBack"];
  const p = open(n, true);
  assert.ok(p.el("readout").textContent.startsWith(n.lights[last].text));
});

test("a night that caught nothing points at nothing", () => {
  const n = night();
  n.lights = n.lights.filter((l) => l.outcome !== "caught");
  assert.ok(!open(n, true).el("night").classes.has("example"));
});

test("with Reduce Motion nothing plays, but the night can still be looked through", () => {
  const p = open(night(), true);
  assert.equal(p.frames.length, 0);
  assert.equal(p.el("replay").hidden, true);
  assert.equal(p.el("clock").textContent, "06:00");
  p.slide(0);
  assert.equal(p.el("clock").textContent, "00:00");
  assert.equal(p.circle(0).get("fill"), "rgb(48 48 52)");
});
