import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportData } from "../src/report/data.ts";
import { renderTerminal } from "../src/report/terminal.ts";

function report(over: Partial<ReportData> = {}): ReportData {
  return {
    generatedAt: "2026-12-20T07:30:00.000Z",
    target: null,
    window: { start: null, end: null },
    counts: {
      queued: 0,
      tested: 0,
      killed: 10,
      survived: 1,
      hunting: 0,
      auditing: 0,
      accepted: 5,
      rejected: 2,
      stuck: 1,
    },
    score: { before: 52.6, after: 78.9 },
    scariest: {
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
      sentence: "If anyone changed line 7, every test would still have passed.",
      fixedAt: null,
    },
    accepted: [],
    rejections: [
      { key: "k", short: "kkkkkkkk", gate: 1, reason: "r", at: "2026-12-20T01:00:00.000Z" },
      { key: "j", short: "jjjjjjjj", gate: 2, reason: "r", at: "2026-12-20T01:00:00.000Z" },
    ],
    needsYou: [],
    night: { chaosKills: 3, restarts: 3, resumes: 3, orphansKilled: 1, repeatedSteps: 0, sentBack: 0, coached: 4, lessons: 6, merged: 2, ended: null },
    timeline: Array.from({ length: 300 }, () => ({ ts: "t", agent: "a", type: "x", message: "m" })),
    log: { ok: true, events: 42, head: "0123456789abcdef", error: null },
    ...over,
  };
}

test("the summary is at most 20 lines with no colour codes", () => {
  const text = renderTerminal(report());
  assert.ok(text.split("\n").length <= 20);
  assert.ok(!text.includes("\u001b"));
});

test("the summary shows the headline, the score, the kills and the log check", () => {
  const text = renderTerminal(report());
  assert.ok(text.startsWith("If anyone changed line 7, every test would still have passed."));
  assert.ok(text.includes("Mutation score: 52.6% -> 78.9%"));
  assert.ok(text.includes("Killed by new tests: 5"));
  assert.ok(text.includes("Survived: 9"));
  assert.ok(text.includes("Stuck: 1  Rejected: 2  Still open: 1"));
  assert.ok(text.includes("Insomnia killed the crew 3 times. Steps repeated after restarts: 0."));
  assert.ok(text.includes("Auditor rejections: 2"));
  assert.ok(text.includes("Run log verified: 42 events, head 0123456789ab"));
});

test("the summary counts the briefs from the Coach", () => {
  assert.ok(renderTerminal(report()).includes("Briefs from the Coach: 4"));
});

test("the summary counts the lessons the Coach saved", () => {
  assert.ok(renderTerminal(report()).split("\n").includes("Lessons the Coach saved: 6"));
});

test("the summary counts the merged pull requests", () => {
  assert.ok(renderTerminal(report()).includes("Merged after the quality gate passed: 2"));
});

test("an empty night prints n/a and an unverified log prints the error", () => {
  const text = renderTerminal(
    report({
      scariest: null,
      score: { before: null, after: null },
      log: { ok: false, events: 0, head: null, error: "no events file" },
    }),
  );
  assert.ok(text.includes("nothing to report"));
  assert.ok(text.includes("Mutation score: n/a -> n/a"));
  assert.ok(text.includes("Run log NOT verified: no events file"));
  const noError = renderTerminal(report({ log: { ok: false, events: 0, head: null, error: null } }));
  assert.ok(noError.includes("unknown error"));
});
