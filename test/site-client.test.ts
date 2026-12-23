import assert from "node:assert/strict";
import { test } from "node:test";
import { DOWN_S, RUN_UP_S, STEPS } from "../src/site/scenes.ts";
import { startSite } from "../src/site/site-client.ts";
import { RECOUNT, siteNight } from "./fixtures/site.ts";

type Listener = (event?: unknown) => void;

/** Just enough of an element for the page: classes, a place on screen, listeners, and a canvas or a film. */
class El {
  textContent = "";
  classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  style: Record<string, string> = {};
  children: El[] = [];
  className = "";
  box = { top: 0, bottom: 0, height: 0 };
  clientWidth = 1000;
  clientHeight = 500;
  width = 0;
  height = 0;
  playing = false;
  refuses = false;
  clicks = 0;
  arcs = 0;
  words: string[] = [];
  listeners = new Map<string, Listener>();
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, fn);
  }
  click(): void {
    this.clicks += 1;
    this.listeners.get("click")?.();
  }
  setAttribute(_name: string, value: string): void {
    this.className = value;
  }
  getBoundingClientRect() {
    return this.box;
  }
  querySelectorAll(): El[] {
    return this.children;
  }
  play(): Promise<void> {
    this.playing = !this.refuses;
    return this.refuses ? Promise.reject(new Error("not allowed")) : Promise.resolve();
  }
  pause(): void {
    this.playing = false;
  }
  getContext() {
    return {
      setTransform: () => undefined, beginPath: () => undefined, fill: () => undefined, stroke: () => undefined, fillRect: () => undefined,
      clearRect: () => {
        this.arcs = 0;
        this.words = [];
      },
      arc: () => {
        this.arcs += 1;
      },
      fillText: (word: string) => this.words.push(word),
    };
  }
}

function open(calm = false) {
  const night = siteNight();
  const byId = new Map<string, El>();
  const el = (id: string): El => {
    const found = byId.get(id) ?? new El();
    byId.set(id, found);
    return found;
  };
  el("night-data").textContent = JSON.stringify(night);
  el("recount-data").textContent = JSON.stringify(RECOUNT);
  el("ear").children = Array.from({ length: 6 }, () => new El());
  el("stage").children = STEPS.map(() => new El());
  el("stage").box = { top: 900, bottom: 8000, height: 7000 };
  el("night").box.bottom = 500;
  el("plug").box = { top: 9000, bottom: 10000, height: 1000 };
  el("morning").box.top = 11000;
  el("replay").textContent = "Replay";
  el("commands").textContent = "node";
  const body = new El();
  const frames: Array<(now: number) => void> = [];
  const page = new Map<string, Listener[]>();
  const seen: Array<(visible: boolean) => void> = [];
  const copied: string[] = [];
  let now = 0;
  class Observer {
    tell: (entries: Array<{ isIntersecting: boolean }>) => void;
    constructor(tell: Observer["tell"]) {
      this.tell = tell;
    }
    observe(): void {
      seen.push((isIntersecting) => this.tell([{ isIntersecting }]));
    }
  }
  startSite(
    { getElementById: el, body } as unknown as Document,
    {
      innerHeight: 900, devicePixelRatio: 2, IntersectionObserver: Observer, matchMedia: () => ({ matches: calm }),
      requestAnimationFrame: (fn: (now: number) => void) => frames.push(fn),
      addEventListener: (type: string, fn: Listener) => page.set(type, [...(page.get(type) ?? []), fn]),
      navigator: { clipboard: { writeText: (text: string) => Promise.resolve(copied.push(text)) } },
    } as unknown as Window,
  );
  const run = (seconds: number): void => {
    for (let i = 0; i < seconds * 50; i++) {
      now += 20;
      frames.splice(0).forEach((fn) => fn(now));
    }
  };
  const tell = (type: string): void => page.get(type)?.forEach((fn) => fn());
  const [showRecount, showFilms] = seen;
  return { el, body, frames, run, tell, copied, showRecount, showFilms, ear: () => el("ear").children.map((c) => c.className) };
}

test("the stage follows the scroll bar and shows one text at a time", () => {
  const p = open();
  assert.ok(p.body.classes.has("live") && p.el("stage").classes.has("live"));
  p.el("stage").box.top = 0;
  p.tell("scroll");
  p.run(2);
  assert.equal(p.el("stage-canvas").arcs, 40);
  assert.equal(p.el("stage-canvas").width, 2000);
  assert.equal(p.el("stage").children[0].style.opacity, "1.000");
  assert.equal(p.el("stage").children[1].style.opacity, "0.000");
  p.el("stage").box.top = -(6100 * 7) / 8.35;
  p.tell("scroll");
  p.run(2);
  assert.equal(p.el("stage").children[7].style.opacity, "1.000");
  assert.ok(p.el("stage-canvas").words.includes("SonarQube"));
  assert.equal(p.frames.length, 0, "it stops drawing when nothing moves");
});

test("the notch shows the finished night, and the menu bar turns with the morning", () => {
  const p = open();
  assert.equal(p.el("count").textContent, "4");
  assert.equal(p.el("bar-clock").textContent, "06:00");
  assert.deepEqual(p.ear(), ["caught", "caught", "needs-you", "needs-you", "caught", "caught"]);
  assert.ok(!p.body.classes.has("small") && !p.body.classes.has("day"));
  p.el("night").box.bottom = 10;
  p.el("morning").box.top = 0;
  p.tell("scroll");
  assert.ok(p.body.classes.has("small") && p.body.classes.has("day"));
  p.el("notch").click();
  assert.equal(p.el("replay").clicks, 1);
  p.el("replay").textContent = "Pause";
  p.el("notch").click();
  assert.equal(p.el("replay").clicks, 1);
});

test("a press kills the crew: outlines and a timer in the notch, then the same lights again", () => {
  const p = open();
  p.el("plug").box = { top: 100, bottom: 900, height: 800 };
  p.tell("scroll");
  assert.equal(p.el("count").textContent, "1");
  assert.equal(p.el("bar-clock").textContent, "01:00");
  p.el("kill").click();
  p.run(RUN_UP_S + DOWN_S / 2);
  assert.ok(p.el("notch").classes.has("down"));
  assert.match(p.el("count").textContent, /^0:1[45]$/);
  assert.equal(p.el("plug-status").textContent, "04:00. The crew is dead. This is kill 2 of 2.");
  p.el("kill").click(); // ignored while the crew is dead
  p.run(DOWN_S + 1);
  assert.ok(!p.el("notch").classes.has("down"));
  assert.equal(p.el("count").textContent, "3");
  assert.equal(p.el("plug-status").textContent, "Back after 30 seconds. Every light is where it was.");
  assert.equal(p.frames.length, 0);
  p.el("kill").click();
  p.run(RUN_UP_S + 1);
  assert.equal(p.el("plug-status").textContent, "01:00. The crew is dead. This is kill 1 of 2.");
  p.el("plug").box = { top: -900, bottom: -10, height: 800 };
  p.tell("scroll");
  p.run(0.5);
  assert.equal(p.el("count").textContent, "4", "scrolled away, the notch is back at the morning");
});

test("the recount runs once it is on screen", () => {
  const p = open();
  assert.equal(p.el("recount-count").textContent, "4");
  p.showRecount(false);
  p.run(1);
  assert.equal(p.el("recount-count").textContent, "4");
  p.showRecount(true);
  p.run(4);
  assert.equal(p.el("recount-count").textContent, "6");
  p.tell("resize");
  p.run(1);
});

test("the recordings play only while they are on screen, and the button stops them", async () => {
  const p = open();
  const films = [p.el("film-mac"), p.el("film-phone")];
  assert.ok(films.every((f) => !f.playing));
  p.showFilms(true);
  assert.ok(films.every((f) => f.playing));
  p.el("films").click();
  assert.ok(films.every((f) => !f.playing));
  assert.equal(p.el("films").textContent, "Play the recordings");
  films[0].refuses = true;
  p.el("films").click();
  assert.ok(!films[0].playing && films[1].playing);
  p.showFilms(false);
  assert.ok(films.every((f) => !f.playing));
  p.el("copy").click();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(p.copied, ["node"]);
  assert.equal(p.el("copy").textContent, "Copied");
});

test("with Reduce Motion the story stands still and the recordings wait", () => {
  const p = open(true);
  assert.ok(!p.el("stage").classes.has("live"));
  assert.equal(p.el("recount-count").textContent, "6");
  p.showFilms(true);
  assert.ok(!p.el("film-mac").playing);
  assert.equal(p.el("films").textContent, "Play the recordings");
});
