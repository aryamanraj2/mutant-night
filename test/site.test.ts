import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildReportPage, buildSite } from "../bin/site.ts";
import { REPORT } from "../src/site/guide.ts";
import { renderSite } from "../src/site/page.ts";
import { reportPage } from "../src/site/report-page.ts";
import { night } from "./fixtures/night.ts";
import { RECOUNT, siteNight } from "./fixtures/site.ts";

const ROOT = new URL("../", import.meta.url);

/** The page without its scripts and data, which hold some of the same words. */
function page(over: Parameters<typeof night>[0] = {}): string {
  return renderSite(siteNight(over), RECOUNT).split('<script type="application/json"')[0];
}

test("the notch and the lights come first, then the story in order, with one h1", () => {
  const html = page();
  const marks = [
    'id="notch"', '<section class="night"', "this comes out of the real notch", "Your tests pass.<br>These bugs got through anyway.",
    "Judges, start here.</h2>", "What you are here to find out", "We planted 40 small bugs.",
    "Take one bug.", "Who does what.", "Pull the plug.", "06:00. Good morning.", "Then we counted again.",
    "Built for the Night Shift hackathon by WeMakeDevs, Sonar and Future AGI.",
  ];
  const places = marks.map((m) => html.indexOf(m));
  assert.ok(places.every((p) => p >= 0), `a part is missing: ${places}`);
  assert.deepEqual([...places].sort((a, b) => a - b), places);
  assert.equal(html.match(/<h1[ >]/g)?.length, 1);
});

test("the head carries the title, the description and the share card", () => {
  const html = page();
  assert.ok(html.includes("<title>Mutant Night</title>"));
  assert.ok(html.includes('name="viewport"'));
  assert.ok(html.includes('name="description"'));
  assert.ok(html.includes('property="og:title"'));
  assert.ok(html.includes('property="og:description"'));
  assert.ok(html.includes('<meta property="og:url" content="https://aryamanraj2.github.io/mutant-night/">'));
  assert.ok(html.includes('content="https://aryamanraj2.github.io/mutant-night/docs/images/notch-finished.png"'));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
});

test("the numbers come from the night and the recount", () => {
  const html = page();
  for (const text of [
    "We planted 40 small bugs.", "The old tests noticed 26.", "14 got past them.", "12 of those sit in tested code.", "The night caught 4.",
    "2 more need a person. The other 8 were still open at 06:00", "killed the whole crew 2 times", "ran all 40 against the new tests",
    "The score is 80.0% now. Before the night it was 65.0%.", '<span id="recount-count">6</span> of 14 caught', "2 need a person", "6 are still open",
    "4 pull requests merged that night", "2 are waiting for a person", "ran all 40 bugs again, and the new tests catch 6 of the 14",
  ]) {
    assert.ok(html.includes(text), text);
  }
  const more = page({ counts: { ...night().counts, planted: 2023, lights: 505, caught: 168, needsYou: 22, open: 315 } });
  assert.ok(more.includes("We planted 2,023 small bugs.") && more.includes("The old tests noticed 1,518.") && more.includes("The night caught 168."));
});

test("the story of the test that was sent back is told with its own times and words", () => {
  const html = page();
  assert.ok(html.includes("Line 1. <code>a &amp;&amp; b</code> became <code>a || b</code>, and every old test still passed."));
  assert.ok(html.includes("Sent back at 00:27."));
  assert.ok(html.includes("starts with “Use &lt;a&gt; brace”."));
  assert.ok(html.includes("Caught at 00:30."));
  assert.throws(() => page({ sentBack: [] }), /this night has none/);
});

test("it says the crew came back and no test was accepted twice only when that is true", () => {
  const both = page();
  assert.ok(both.includes("It came back every time, and no test was accepted twice."));

  const [first, second] = night().crashes;
  const gone = page({ crashes: [first, { ...second, backAt: null }] });
  assert.ok(!gone.includes("It came back every time"));
  assert.ok(gone.includes("No test was accepted twice."));

  const twice = page({ acceptedTwice: 1 });
  assert.ok(twice.includes("It came back every time."));
  assert.ok(!twice.includes("no test was accepted twice"));
  assert.ok(!twice.includes("No test was accepted twice"));

  const neither = page({ crashes: [{ ...first, backAt: null }], acceptedTwice: 2 });
  assert.ok(!neither.includes("It came back"));
  assert.ok(!neither.includes("accepted twice"));

  const none = page({ crashes: [] });
  assert.ok(!none.includes("It came back every time"));
});

test("a night without a target says 'the code'", () => {
  assert.ok(page({ target: null }).includes("<code>the code</code>"));
});

test("a target file name with < is escaped", () => {
  assert.ok(page({ target: { repo: "me/target", file: "lib/<b>x.js", commit: "abc1234" } }).includes("<code>lib/&lt;b&gt;x.js</code>"));
  const html = renderSite(siteNight({ target: { repo: "r", file: "</script><b>", commit: "c" } }), RECOUNT);
  assert.ok(!html.includes("</script><b>"));
});

test("the plug-pulling steps are in a code block that can be scrolled by keyboard", () => {
  const html = page();
  assert.ok(html.includes('<pre tabindex="0"><code id="commands">git clone https://github.com/aryamanraj2/mutant-night &amp;&amp; cd mutant-night &amp;&amp; npm ci\n'));
  assert.ok(html.includes("export NIGHT_RUNS_DIR=/tmp/mutant-night-plug\n"));
  assert.ok(html.includes("FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20</code></pre>"));
});

test("the five roles and the judges' links are all there", () => {
  const html = page();
  for (const role of ["Saboteur", "Hunter", "Auditor", "Coach", "Insomnia"]) {
    assert.ok(html.includes(`<dt>${role}</dt>`), role);
  }
  for (const end of ["blob/main/runs/night2/night-shift.log", "2026-12-22T18%3A30%3A00Z..2026-12-23T00%3A31%3A00Z", "#sonarqube-stopped-us-three-times", "#sonarqube-rejects-a-test-a-drill", "#ai-tools-used", "#report-and-verify", "#cross-examining-the-tests", "#how-it-works", "#run-it", "morning-report-lights.html"]) {
    assert.ok(html.includes(`${end}"`), end);
  }
});

test("every link inside the page and every file it loads exists", () => {
  const html = page();
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(html.includes(`id="${id}"`), `#${id}`);
  }
  const files = [...html.matchAll(/(?:src|poster|href)="((?:docs|runs)\/[^"#]+)"/g)].map((m) => m[1]);
  assert.ok(files.length >= 5);
  files.forEach((file) => assert.ok(existsSync(new URL(file, ROOT)), file));
});

test("every link into the README lands on one of its headings", () => {
  const readme = readFileSync(new URL("README.md", ROOT), "utf8");
  const headings = [...readme.matchAll(/^#+ (.+)$/gm)].map(([, h]) => h.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-"));
  const wanted = [...page().matchAll(/github\.com\/aryamanraj2\/mutant-night#([^"]+)"/g)].map(([, id]) => id);
  assert.ok(wanted.length >= 6);
  wanted.forEach((id) => assert.ok(headings.includes(id), `#${id}`));
});

test("the guide has four steps, and every question has an answer and a proof", () => {
  const guide = page().split('id="judges"')[1].split("</section>")[0];
  assert.equal(guide.match(/<li><div class="picture"/g)?.length, 4);
  const questions = guide.split('<ul class="judges">')[1].split("<li>").slice(1);
  assert.equal(questions.length, 7);
  questions.forEach((q) => assert.match(q, /<h3>.+\?<\/h3><div><p>.+<\/p><nav aria-label=".+"><a href=/));
});

test("drawings are hidden from screen readers and their words are not", () => {
  const html = page();
  const pens = html.match(/<svg class="pen[^>]*>/g) ?? [];
  assert.ok(pens.length >= 8 && pens.every((p) => p.includes('aria-hidden="true"')));
  assert.ok(html.includes("out of the Dynamic Island.") && html.includes("Every dot is a bug we planted"));
});

test("nothing loads from another host", () => {
  const html = renderSite(siteNight(), RECOUNT);
  assert.ok(!/\b(?:src|poster)\s*=\s*["']?(?:https?:)?\/\//i.test(html), "src=");
  assert.ok(!/<link\b/i.test(html), "<link");
  assert.ok(!/@import/i.test(html), "@import");
  assert.ok(!/url\(/i.test(html), "url(");
});

test("the scripts and the data close the body, as in the report", () => {
  const html = renderSite(siteNight(), RECOUNT);
  assert.ok(html.indexOf('id="night-data"') > html.indexOf("</main>"));
  assert.ok(html.trimEnd().endsWith("</script>\n</body></html>"));
});

test("the committed index.html equals buildSite()", () => {
  const committed = readFileSync(new URL("index.html", ROOT), "utf8");
  assert.ok(committed === buildSite(), "index.html is out of date: run `node bin/site.ts`");
});

test("node bin/site.ts writes index.html next to the README and prints where", () => {
  const out = execFileSync("node", [fileURLToPath(new URL("bin/site.ts", ROOT))], { encoding: "utf8" });
  assert.equal(out.trim(), fileURLToPath(new URL("index.html", ROOT)));
  assert.ok(readFileSync(new URL("index.html", ROOT), "utf8") === buildSite());
});

test("the committed morning report equals buildReportPage(), and what it loads exists", () => {
  const committed = readFileSync(new URL(REPORT, ROOT), "utf8");
  assert.ok(committed === buildReportPage(), `${REPORT} is out of date: run \`node bin/site.ts\``);
  const files = [...committed.matchAll(/\s(?:src|poster)="([^"]+)"/g)].map(([, file]) => file);
  assert.equal(files.length, 2);
  files.forEach((file) => assert.ok(existsSync(new URL(file, new URL(REPORT, ROOT))), file));
});

test("the film goes between the lights and the words, and a page without them is refused", () => {
  const html = readFileSync(new URL(REPORT, ROOT), "utf8");
  assert.ok(html.indexOf('id="field"') < html.indexOf('id="film"') && html.indexOf('id="film"') < html.indexOf("<main>"));
  assert.throws(() => reportPage("<html></html>", siteNight()), /the report has no/);
});
