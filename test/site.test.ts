import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSite } from "../bin/site.ts";
import { renderSite } from "../src/site/page.ts";
import { night } from "./fixtures/night.ts";

const ROOT = new URL("../", import.meta.url);

/** The page without its script and data, which hold some of the same words. */
function page(over: Parameters<typeof night>[0] = {}): string {
  return renderSite(night(over)).split('<script type="application/json"')[0];
}

function withCounts(change: Partial<ReturnType<typeof night>["counts"]>): string {
  return page({ counts: { ...night().counts, ...change } });
}

test("the panel comes first, then the six parts in order, with one h1", () => {
  const html = page();
  const marks = [
    '<section class="night"',
    "Your tests pass. These bugs got through anyway.",
    "One night, nobody watching",
    "Who does what",
    "Pull the plug yourself",
    "Check our work",
    "Built for the Night Shift hackathon by WeMakeDevs, Sonar and Future AGI.",
  ];
  const places = marks.map((m) => html.indexOf(m));
  assert.ok(places.every((p) => p >= 0), `a part is missing: ${places}`);
  assert.deepEqual([...places].sort((a, b) => a - b), places);
  assert.equal(html.match(/<h1[ >]/g)?.length, 1);
  assert.ok(html.includes('<body>\n<section class="night"'), "the panel is the first thing in the body");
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

test("the intro has three buttons and the first one is filled", () => {
  const html = page();
  assert.ok(html.includes('<a class="button fill" href="runs/night2/morning-report-lights.html">Read the morning report</a>'));
  assert.ok(html.includes('<a class="button" href="https://github.com/aryamanraj2/mutant-night">Code on GitHub</a>'));
  assert.ok(html.includes('href="https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night">SonarQube</a>'));
});

test("the numbers come from the night: change a count and the page changes", () => {
  const html = page();
  assert.ok(html.includes("<dt>40</dt><dd><p>small bugs planted in <code>lib/a.js</code>, one at a time.</p></dd>"));
  assert.ok(html.includes("<dt>14</dt><dd><p>got past the old tests.</p>"));
  assert.ok(html.includes("<dt>4</dt><dd><p>are caught now."));
  assert.ok(html.includes("<dt>2</dt><dd><p>times a script killed the whole crew."));
  assert.ok(html.includes("<dt>10</dt><dd><p>are left: 2 need a person, 8 are still open. The night ran out first.</p>"));

  const changed = withCounts({ planted: 2023, lights: 505, caught: 168, needsYou: 22, open: 315 });
  assert.ok(changed.includes("<dt>2,023</dt>"));
  assert.ok(changed.includes("<dt>505</dt>"));
  assert.ok(changed.includes("<dt>168</dt>"));
  assert.ok(changed.includes("<dt>337</dt><dd><p>are left: 22 need a person, 315 are still open."));
  assert.ok(!changed.includes("<dt>40</dt>"));
});

test("the crash count follows the night's crashes", () => {
  const one = page({ crashes: night().crashes.slice(0, 1) });
  assert.ok(one.includes("<dt>1</dt><dd><p>times a script killed the whole crew."));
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
  assert.ok(neither.includes("times a script killed the whole crew.</p>"));

  const none = page({ crashes: [] });
  assert.ok(!none.includes("It came back every time"));
});

test("a night without a target says 'the code'", () => {
  assert.ok(page({ target: null }).includes("small bugs planted in the code, one at a time."));
});

test("a target file name with < is escaped", () => {
  const html = page({ target: { repo: "me/target", file: "lib/<b>x.js", commit: "abc1234" } });
  assert.ok(html.includes("<code>lib/&lt;b&gt;x.js</code>, one at a time."));
  assert.ok(!html.includes("lib/<b>x.js"));
  assert.ok(!renderSite(night({ target: { repo: "r", file: "</script><b>", commit: "c" } })).includes("</script><b>"));
});

test("the plug-pulling steps are in a code block that can be scrolled by keyboard", () => {
  const html = page();
  assert.ok(html.includes('<pre tabindex="0"><code>git clone https://github.com/aryamanraj2/mutant-night &amp;&amp; cd mutant-night &amp;&amp; npm ci\n'));
  assert.ok(html.includes("export NIGHT_RUNS_DIR=/tmp/mutant-night-plug\n"));
  assert.ok(html.includes("FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20</code></pre>"));
});

test("the five roles and the proof links are all there", () => {
  const html = page();
  for (const role of ["Saboteur", "Hunter", "Auditor", "Coach", "Insomnia"]) {
    assert.ok(html.includes(`<dt>${role}</dt>`), role);
  }
  assert.ok(html.includes("The crew runs on Omega. Every step is saved before the next one starts."));
  assert.ok(html.includes('href="https://github.com/aryamanraj2/mutant-night/blob/main/runs/night2/night-shift.log">The night&#39;s log</a>'));
  assert.ok(html.includes('href="https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged">The merged pull requests</a>'));
  assert.ok(html.includes("#cross-examining-the-tests"));
  assert.ok(html.includes("#run-it"));
});

test("nothing loads from another host", () => {
  const html = renderSite(night());
  assert.ok(!/\bsrc\s*=/i.test(html), "src=");
  assert.ok(!/<link\b/i.test(html), "<link");
  assert.ok(!/@import/i.test(html), "@import");
  assert.ok(!/url\(/i.test(html), "url(");
});

test("the panel script and the night's data close the body, as in the report", () => {
  const html = renderSite(night());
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
