import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportData, ReportMutant } from "../src/report/data.ts";
import { escapeHtml, renderHtml } from "../src/report/html.ts";
import type { MutantStatus } from "../src/store/db.ts";

// A half-hour offset, so a UTC time cannot pass for a local one.
process.env.TZ = "Asia/Kolkata";

function mutant(over: Partial<ReportMutant> = {}): ReportMutant {
  return {
    key: "a".repeat(64),
    short: "aaaaaaaa",
    file: "lib/a.js",
    line: 7,
    column: 1,
    mutatorName: "ConditionalExpression",
    replacement: "false",
    status: "accepted",
    reason: null,
    prUrl: null,
    attempts: 1,
    ...over,
  };
}

function emptyCounts(): Record<MutantStatus, number> {
  return {
    queued: 0,
    tested: 0,
    killed: 0,
    survived: 0,
    hunting: 0,
    auditing: 0,
    accepted: 0,
    rejected: 0,
    stuck: 0,
  };
}

function report(over: Partial<ReportData> = {}): ReportData {
  return {
    generatedAt: "2026-12-20T07:30:00.000Z",
    target: null,
    window: { start: null, end: null },
    counts: emptyCounts(),
    score: { before: null, after: null },
    scariest: null,
    accepted: [],
    rejections: [],
    needsYou: [],
    night: { chaosKills: 0, restarts: 0, resumes: 0, orphansKilled: 0, repeatedSteps: 0, sentBack: 0, coached: 0, lessons: 0, merged: 0, ended: null },
    timeline: [],
    log: { ok: true, events: 3, head: "0123456789abcdef0123", error: null },
    ...over,
  };
}

test("escapeHtml escapes tags, quotes and ampersands", () => {
  assert.equal(escapeHtml("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(escapeHtml(`a "b" 'c' & d`), "a &quot;b&quot; &#39;c&#39; &amp; d");
  assert.equal(escapeHtml("&lt;"), "&amp;lt;");
});

test("a reason containing a script tag comes out escaped", () => {
  const html = renderHtml(
    report({
      needsYou: [mutant({ status: "stuck", reason: "<script>alert(1)</script>" })],
      rejections: [{ key: "k", short: "kkkkkkkk", gate: 2, reason: "<b>bad</b> & \"worse\"", at: "2026-12-20T01:00:00.000Z" }],
    }),
  );
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("&lt;b&gt;bad&lt;/b&gt; &amp; &quot;worse&quot;"));
});

test("PR links appear only for github.com URLs", () => {
  const html = renderHtml(
    report({
      accepted: [
        { ...mutant({ prUrl: "https://github.com/me/repo/pull/3" }), at: "2026-12-20T01:05:00.000Z" },
        { ...mutant({ prUrl: "javascript:alert(1)", line: 8 }), at: null },
        { ...mutant({ prUrl: null, line: 9 }), at: null },
      ],
    }),
  );
  assert.ok(html.includes('<a href="https://github.com/me/repo/pull/3">'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(html.includes("javascript:alert(1)"));
  assert.ok(html.includes("no PR"));
  assert.ok(html.includes("06:35"));
});

test("empty sections say so in one line", () => {
  const html = renderHtml(report());
  assert.ok(html.includes("Nothing stuck. Nothing needs you."));
  assert.ok(html.includes("The Auditor refused nothing."));
  assert.ok(html.includes("No new test was accepted."));
  assert.ok(html.includes("No events were logged."));
  assert.ok(html.includes("nothing to report"));
  assert.ok(html.includes("n/a → <span"));
});

test("the headline, the score, the Insomnia numbers and the footer appear", () => {
  const html = renderHtml(
    report({
      target: { repo: "me/target", file: "lib/a.js", commit: "abc1234567890" },
      scariest: { ...mutant(), sentence: "If anyone broke it, every test would still have passed.", fixedAt: null },
      score: { before: 62.5, after: 87.5 },
      counts: { ...emptyCounts(), accepted: 2, stuck: 1, rejected: 1, survived: 3, hunting: 1 },
      night: { chaosKills: 4, restarts: 5, resumes: 6, orphansKilled: 2, repeatedSteps: 1, sentBack: 0, coached: 0, lessons: 0, merged: 0, ended: "watchdog.done" },
      timeline: [{ ts: "2026-12-20T03:04:05.000Z", agent: "hunter", type: "hunt.done", message: "did <it>" }],
      rejections: [{ key: "k", short: "kkkkkkkk", gate: 4, reason: "touches src", at: "2026-12-20T02:00:00.000Z" }],
    }),
  );
  assert.ok(html.includes("<h1>If anyone broke it, every test would still have passed.</h1>"));
  assert.ok(html.includes("62.5% → <span"));
  assert.ok(html.includes("87.5%"));
  assert.ok(html.includes("Insomnia killed the crew 4 times. Steps repeated after restarts: 1."));
  assert.ok(html.includes("Restarts: 5. Resumes: 6. Orphaned Tirions killed: 2."));
  assert.ok(html.includes("watchdog.done"));
  assert.ok(html.includes("me/target @ abc1234567"));
  assert.ok(html.includes("<b>8</b>survived"));
  assert.ok(html.includes("<b>2</b>killed by new tests"));
  assert.ok(html.includes("<b>4</b>still open"));
  assert.ok(html.includes("refused at gate 4 (07:30)"));
  assert.ok(html.includes("touches src"));
  assert.ok(html.includes("<td>08:34</td><td>hunter</td><td>did &lt;it&gt;</td>"));
  assert.ok(html.includes("Run log verified: 3 events, head 0123456789ab"));
  assert.ok(html.includes("Generated 2026-12-20T07:30:00.000Z"));
});

test("a stuck mutant without a reason still shows up", () => {
  const html = renderHtml(report({ needsYou: [mutant({ status: "stuck", reason: null })] }));
  assert.ok(html.includes("no reason recorded"));
  assert.ok(!html.includes("Nothing stuck"));
});

test("a broken log is shown as not verified", () => {
  const html = renderHtml(
    report({ log: { ok: false, events: 1, head: null, error: "line 2: hash mismatch" } }),
  );
  assert.ok(html.includes("Run log NOT verified: line 2: hash mismatch"));
  const noError = renderHtml(report({ log: { ok: false, events: 0, head: null, error: null } }));
  assert.ok(noError.includes("unknown error"));
});

test("the page is self-contained, with no scripts or external resources, and small for a 300-event night", () => {
  const timeline = Array.from({ length: 300 }, (_, i) => ({
    ts: "2026-12-20T03:04:05.000Z",
    agent: "hunter",
    type: "hunt.done",
    message: `mutant ${i}: fake test written and checked by the gates`,
  }));
  const html = renderHtml(report({ timeline }));
  assert.ok(html.length < 60_000, `page is ${html.length} bytes`);
  assert.ok(!/<script|<link|<img|src=|https?:\/\/(?!github\.com)/i.test(html));
  assert.ok(html.includes("prefers-color-scheme"));
  assert.ok(html.includes("viewport"));
});

test("the summary sits under the headline, escaped, and is left out when absent or empty", () => {
  const data = report({
    target: { repo: "me/target", file: "lib/a.js", commit: "abc1234567890" },
    scariest: { ...mutant(), sentence: "If anyone broke it, every test would still have passed.", fixedAt: null },
  });
  const html = renderHtml(data, "A good night <b>mostly</b>.");
  const headlineAt = html.indexOf("</h1>");
  const summaryAt = html.indexOf("A good night &lt;b&gt;mostly&lt;/b&gt;.");
  assert.ok(summaryAt > headlineAt && headlineAt > 0);
  assert.ok(html.indexOf("<h2>Mutation score</h2>") > summaryAt);
  assert.ok(!html.includes("<b>mostly</b>"));
  for (const none of [renderHtml(data), renderHtml(data, "")]) {
    assert.ok(!none.includes('<div class="card">A good night'));
    assert.ok(!none.includes('</p><div class="card"></div>'));
  }
});

test("an unparseable timestamp is printed as it is", () => {
  const html = renderHtml(
    report({ timeline: [{ ts: "yesterday", agent: "a", type: "t", message: "m" }] }),
  );
  assert.ok(html.includes("<td>yesterday</td>"));
});
