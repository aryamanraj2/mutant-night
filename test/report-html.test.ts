import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import type { ReportData } from "../src/report/data.ts";
import { escapeHtml, renderHtml } from "../src/report/html.ts";
import { inlineJson, panelScript, renderPanel } from "../src/report/panel.ts";
import { MUTANT_STATUSES } from "../src/store/db.ts";
import type { MutantStatus } from "../src/store/db.ts";
import { at, caught, light, night } from "./fixtures/night.ts";

function report(over: Partial<ReportData> = {}): ReportData {
  return {
    generatedAt: at(361), target: null, window: { start: null, end: null },
    counts: Object.fromEntries(MUTANT_STATUSES.map((s) => [s, 0])) as Record<MutantStatus, number>,
    score: { before: null, after: null }, scariest: null, accepted: [], rejections: [], needsYou: [],
    night: { chaosKills: 2, restarts: 0, resumes: 2, orphansKilled: 0, repeatedSteps: 0, sentBack: 0, coached: 0, lessons: 0, merged: 4, ended: null },
    timeline: [{ ts: at(64), agent: "hunter", type: "hunt.done", message: "did <it>" }],
    log: { ok: true, events: 3, head: "0123456789abcdef0123", error: null },
    ...over,
  };
}

/** The page without its script and data, which hold some of the same words. */
function page(over: Parameters<typeof night>[0] = {}, data: Partial<ReportData> = {}, summary?: string): string {
  return renderHtml(report(data), night(over), summary).split('<script type="application/json"')[0];
}

test("escapeHtml escapes tags, quotes and ampersands", () => {
  assert.equal(escapeHtml(`<b a="1" c='2'> & d`), "&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt; &amp; d");
});

test("the lead tells the night in numbers, and says what SonarQube did only when it is true", () => {
  const html = page();
  assert.ok(html.includes("<h1>4 bugs can&#39;t come back.</h1>"));
  assert.ok(html.includes("planted 40 small bugs in <code>lib/a.js</code>"));
  assert.ok(html.includes("The old tests noticed 26. The other 14 are the lights above."));
  assert.ok(html.includes("Between 00:00 and 06:00 the crew wrote a test that catches 4 of them."));
  assert.ok(html.includes("Each test was merged only after SonarQube passed it."));
  assert.ok(html.includes("now notice at least 75.0% of the planted bugs. Before, it was 65.0%."));
  assert.ok(!page({}, { night: { ...report().night, merged: 3 } }).includes("only after SonarQube"));
  assert.ok(!page({ score: { before: null, after: null } }).includes("Before, it was"));
});

test("what went wrong comes first and leaves nothing out", () => {
  const html = page();
  assert.ok(html.indexOf("What went wrong") < html.indexOf("Needs you</h2>"));
  assert.ok(html.includes("<dt>8</dt>"));
  assert.ok(html.includes("7 were never started."));
  assert.ok(html.includes('Line 7 had a test waiting for its check at 06:00 (<a href="https://github.com/me/target/pull/77">pull request 77</a>).'));
  assert.ok(html.includes("hunt was stopped by permission prompts. Tirion asked, and nobody was up to answer."));
  assert.ok(html.includes("times the crew was killed. We do that on purpose"));
  assert.ok(html.includes("It came back 2 times, usually after 30 seconds. No test was accepted twice."));
  const once = page({ crashes: [{ at: at(10), backAt: at(10.5), stage: null, by: "other" }] });
  assert.ok(once.includes("time the crew died. It came back after 30 seconds. No test was accepted twice."));
});

test("other ways a night can go wrong are named too", () => {
  const crash = { at: at(10), backAt: null, stage: null, by: "other" as const };
  const lights = [light({ status: "hunting" }), light({ status: "rejected" }), light({ outcome: "needs-you", status: "stuck", why: "stopped", reason: null })];
  const counts = { planted: 3, lights: 3, caught: 0, needsYou: 1, judged: 0, stopped: 1, open: 2, inProgress: 1, neverStarted: 0, rejected: 1 };
  const html = page({ lights, counts, crashes: [crash], acceptedTwice: 1, log: { ok: false, events: 1, head: null, error: "line 2: hash mismatch" } });
  assert.ok(html.includes("The run log does not check out: line 2: hash mismatch."));
  assert.ok(html.includes("was still being hunted at 06:00."));
  assert.ok(html.includes("The Auditor refused the tests for 1."));
  assert.ok(html.includes("stopped after every try failed"));
  assert.ok(html.includes("time the crew died. It came back 0 times. 1 test was accepted twice."));
  assert.ok(html.includes("No reason recorded."));
  assert.ok(!html.includes("checks out:"));
  assert.ok(!html.includes("not to scale"));
});

test("a perfect night says so without cheering", () => {
  const lights = [caught(1, 5)];
  const counts = { planted: 1, lights: 1, caught: 1, needsYou: 0, judged: 0, stopped: 0, open: 0, inProgress: 0, neverStarted: 0, rejected: 0 };
  const html = page({ lights, counts, crashes: [] });
  assert.ok(html.includes("Nothing we know of. That is rare, so look twice."));
  assert.ok(html.includes("Nothing got stuck, so nothing needs you."));
  assert.ok(html.includes("<h1>1 bug can&#39;t come back.</h1>"));
});

test("the sent-back story has its times, the tip and the pull request", () => {
  const back = {
    key: caught(3, 0).key, line: 3, pr: "https://github.com/me/target/pull/119", gate: 4, reason: "does not kill the mutant",
    startedAt: at(146), at: at(147), advice: "Use `a}` with <no> opener.\n\nMore thoughts.", adviceAt: at(147), acceptedAt: at(149),
  };
  const html = page({ sentBack: [back] });
  assert.ok(html.includes("The test that was sent back"));
  assert.ok(html.includes("<dt>02:26</dt>") && html.includes("<dt>02:29</dt>"));
  assert.ok(html.includes("The test still passes, so it catches nothing. Sent back at gate 4."));
  assert.ok(html.includes("“Use <code>a}</code> with &lt;no&gt; opener.”"));
  assert.ok(!html.includes("More thoughts"));
  assert.ok(html.includes('goes in as <a href="https://github.com/me/target/pull/119">pull request 119</a>'));
  const bare = { ...back, key: "none", gate: 2, reason: "touches `src`", startedAt: null, advice: null, adviceAt: null, acceptedAt: null };
  const two = page({ sentBack: [bare, { ...bare, startedAt: at(1) }] });
  assert.ok(two.includes("The tests that were sent back"));
  assert.ok(two.includes("at gate 2: Touches <code>src</code>."));
  assert.ok(!two.includes("goes in as"));
});

test("the best catch shows the line, both answers and the test counts, only when there is one", () => {
  const best = { key: caught(1, 0).key, removed: "return `<x>`;", call: "f('a')", before: "true", after: "false", commit: "b99e160", originalTests: 1998, originalFailures: 0, crewTestFailures: 1 };
  const html = page({ bestCatch: best });
  assert.ok(html.includes("<pre>return `&lt;x&gt;`;</pre>"));
  assert.ok(html.includes("all 1,998 original tests still pass. With the crew's test in place, 1 fails."));
  assert.ok(html.includes("by hand at commit b99e160"));
  assert.ok(page({ bestCatch: { ...best, originalFailures: 3 } }).includes("3 of 1,998 original tests fail"));
  assert.ok(!page().includes("Best catch"));
  assert.ok(!page({ bestCatch: { ...best, key: "other" } }).includes("Best catch"));
});

test("the ones that need a person come with the reason, as an opinion", () => {
  const html = page();
  assert.ok(html.includes("For this one the Hunter says no test can catch the bug"));
  assert.ok(html.includes("That is an opinion. Please check."));
  assert.ok(html.includes("<code>x</code> is never read."));
  assert.ok(html.includes("1 hunt that was stopped"));
  assert.ok(html.includes("Tirion stopped at a permission prompt on every try."));
  assert.ok(!html.includes("impossible"));
});

test("the second opinion, the list of tests and the log", () => {
  const html = page({ crossCheck: { confirmed: 34, knownRule: 12, suspicious: 0, notCheckable: 122 } });
  assert.ok(html.includes("34 confirmed, 12 differ by a known rule, 0 suspicious, 122 not checkable that way."));
  assert.ok(!page().includes("bash"));
  assert.ok(html.includes("<summary>4 new tests</summary>"));
  assert.ok(html.includes("<td>00:30</td><td>line 1</td>"));
  assert.ok(html.includes("<td>line 4</td><td>no pull request</td>"));
  assert.ok(html.includes("<td>01:04</td><td>hunter</td><td>did &lt;it&gt;</td>"));
  assert.ok(page({}, { timeline: [] }).includes("No events were logged."));
  assert.ok(page({}, { timeline: [{ ts: "yesterday", agent: "a", type: "t", message: "m" }] }).includes("<td>yesterday</td>"));
});

test("a page made later says so, and that the crash pauses are not to scale", () => {
  const later = page({ generatedAt: at(900), firstReportAt: at(360) });
  assert.ok(later.includes("This page was made later, on Wednesday 23 December 2026 at 15:00, from the same log. The crew wrote its own page at 06:00, and we kept it."));
  assert.ok(later.includes("not to scale: a real one was about 30 seconds."));
  assert.ok(later.includes("The run log checks out: 1,628 events, head 29f7d4e97c23."));
  assert.ok(!page().includes("made later"));
  assert.ok(!page({ generatedAt: at(900) }).includes("we kept it"));
});

test("the practice crew is never passed off as a result", () => {
  const html = page({ demo: true });
  assert.ok(html.includes("Practice crew, made-up bugs"));
  assert.ok(html.includes("none of this is a result"));
  assert.ok(html.includes("4 practice bugs can&#39;t come back."));
  assert.ok(!html.includes("small bugs in <code>"));
});

test("nothing survived: the page still opens", () => {
  const html = page({ lights: [], target: null, crashes: [] });
  assert.ok(html.includes("No bug got past the old tests, so there is nothing to report."));
});

test("the Reporter's own words are escaped, and left out when there are none", () => {
  assert.ok(page({}, {}, "A <b>good</b> night.").includes("The Reporter adds: A &lt;b&gt;good&lt;/b&gt; night."));
  assert.ok(!page({}, {}, "").includes("The Reporter adds"));
  assert.ok(!page().includes("The Reporter adds"));
});

test("only github.com links become links", () => {
  const html = page({ lights: [{ ...caught(1, 5), pr: "javascript:alert(1)" }] });
  assert.ok(!html.includes('href="javascript'));
  assert.ok(html.includes("<td>javascript:alert(1)</td>"));
});

test("without a script the lights are finished, named and linked", () => {
  const html = renderPanel(night());
  assert.equal(html.match(/class="dot /g)?.length, 14);
  assert.equal(html.match(/class="dot caught"/g)?.length, 4);
  assert.equal(html.match(/<title>/g)?.length, 14);
  assert.ok(html.includes("<title>Line 1. Caught at 00:30, pull request 1. a &amp;&amp; b became a || b</title>"));
  assert.ok(html.includes('viewBox="0 0 12 2"'));
  assert.ok(html.includes("Killed 2×, back 2×"));
  assert.ok(html.includes("2 need you") && html.includes("8 still open"));
  assert.ok(renderPanel(night({ counts: { ...night().counts, needsYou: 1 }, crashes: [] })).includes("1 needs you"));
});

test("the timeline names full hours on a long night and quarters on a short one", () => {
  const hours = (html: string): string[] => [...html.matchAll(/class="hour"[^>]*>([\d:]+)</g)].map((m) => m[1]);
  assert.deepEqual(hours(renderPanel(night())), ["00:00", "01:00", "02:00", "03:00", "04:00", "05:00", "06:00"]);
  assert.deepEqual(hours(renderPanel(night({ end: at(40), crashes: [] }))), ["00:00", "00:15", "00:30", "00:40"]);
});

test("the page carries everything it needs and asks the network for nothing", () => {
  const html = renderHtml(report(), night());
  assert.ok(!/<link|<img|\ssrc=|@import|url\(|fetch\(|XMLHttp|https?:\/\/(?!github\.com)/i.test(html));
  assert.ok(html.includes("prefers-color-scheme") && html.includes("viewport"));
  const script = panelScript();
  assert.ok(!/^\s*(import|export)\s/m.test(script));
  assert.doesNotThrow(() => new vm.Script(script));
});

test("code in a mutant cannot close the data block", () => {
  const evil = night({ lights: [light({ change: "</script><script>alert(1)</script>" })] });
  const html = renderHtml(report(), evil);
  assert.ok(!html.includes("<script>alert(1)"));
  assert.deepEqual(JSON.parse(inlineJson(evil)), evil);
});
