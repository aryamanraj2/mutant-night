import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportData, ReportMutant } from "../src/report/data.ts";
import { DISCORD_LIMIT, discordMessage, postDiscord } from "../src/report/discord.ts";
import type { MutantStatus } from "../src/store/db.ts";

const WEBHOOK = "https://discord.com/api/webhooks/1234567890/SECRET-token-abc_DEF";

function emptyCounts(): Record<MutantStatus, number> {
  return { queued: 0, tested: 0, killed: 0, survived: 0, hunting: 0, auditing: 0, accepted: 0, rejected: 0, stuck: 0 };
}

function mutant(i: number, over: Partial<ReportMutant> = {}): ReportMutant {
  return {
    key: String(i).padStart(64, "0"),
    short: String(i).padStart(8, "0"),
    file: "lib/a.js",
    line: i + 1,
    column: 1,
    mutatorName: "M",
    replacement: "x",
    status: "accepted",
    reason: null,
    prUrl: `https://github.com/aryamanraj2/picomatch/pull/${i + 1}`,
    attempts: 1,
    ...over,
  };
}

function report(over: Partial<ReportData> = {}): ReportData {
  return {
    generatedAt: "2026-12-20T07:30:00.000Z",
    target: null,
    window: { start: null, end: null },
    counts: emptyCounts(),
    score: { before: 62.5, after: 87.5 },
    scariest: null,
    accepted: [],
    rejections: [],
    needsYou: [],
    night: { chaosKills: 3, restarts: 0, resumes: 3, orphansKilled: 0, repeatedSteps: 1, sentBack: 0, coached: 0, lessons: 0, merged: 0, ended: "watchdog.done" },
    timeline: [],
    log: { ok: true, events: 3, head: "0123456789abcdef0123", error: null },
    ...over,
  };
}

function night(accepted: number): ReportData {
  return report({
    counts: { ...emptyCounts(), killed: 20, accepted, rejected: 2, stuck: 1 },
    accepted: Array.from({ length: accepted }, (_, i) => ({ ...mutant(i), at: null })),
    needsYou: [mutant(900, { status: "stuck" })],
  });
}

test("the message has the summary, the score, the counts, Insomnia, the needs-you count, PR links and the path", () => {
  const { content } = discordMessage(night(3), "A good night.", "/runs/morning-report.html");
  assert.ok(content.startsWith("A good night.\n"));
  assert.ok(content.includes("Mutation score: 62.5% → 87.5%"));
  assert.ok(content.includes("Survived: 6, killed by new tests: 3, rejected: 2, stuck: 1"));
  assert.ok(content.includes("Insomnia killed the crew 3 times; steps repeated after restarts: 1"));
  assert.ok(content.includes("Needs you: 1"));
  assert.ok(content.includes("- https://github.com/aryamanraj2/picomatch/pull/3"));
  assert.ok(content.endsWith("Full report: /runs/morning-report.html"));
  assert.ok(!content.includes("more in the report"));
});

test("50 accepted PRs: at most 5 links and at most 2000 characters", () => {
  const { content } = discordMessage(night(50), "x".repeat(600), "/runs/morning-report.html");
  assert.ok(content.length <= DISCORD_LIMIT, `${content.length} characters`);
  assert.equal(content.split("\n").filter((line) => line.startsWith("- https://")).length, 5);
  assert.ok(content.includes("and 45 more in the report"));
  assert.ok(content.endsWith("Full report: /runs/morning-report.html"));
});

test("a night with one PR says 'time' once and a mutant without a PR adds no link", () => {
  const data = report({
    counts: { ...emptyCounts(), accepted: 2 },
    accepted: [{ ...mutant(0), at: null }, { ...mutant(1, { prUrl: null }), at: null }],
    night: { chaosKills: 1, restarts: 0, resumes: 0, orphansKilled: 0, repeatedSteps: 0, sentBack: 0, coached: 0, lessons: 0, merged: 0, ended: null },
  });
  const { content } = discordMessage(data, "ok", "/r.html");
  assert.ok(content.includes("crew 1 time;"));
  assert.equal(content.split("\n").filter((line) => line.startsWith("- https://")).length, 1);
  assert.ok(!discordMessage(report(), "ok", "/r.html").content.includes("Pull requests:"));
});

test("when even the PR list is not enough, the PR list goes first, then the summary is cut", () => {
  const path = `/${"p".repeat(1500)}`;
  const withLinks = discordMessage(night(50), "s".repeat(600), path).content;
  assert.ok(withLinks.length <= DISCORD_LIMIT);
  assert.ok(!withLinks.includes("Pull requests:"));
  assert.ok(withLinks.includes("s".repeat(100)));

  const huge = discordMessage(night(50), "w ".repeat(2000), `/${"p".repeat(1800)}`).content;
  assert.ok(huge.length <= DISCORD_LIMIT);
});

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(statuses: Array<{ status: number; body?: unknown }>, calls: Call[]): typeof fetch {
  return async (input, init) => {
    calls.push({ url: String(input), init });
    const next = statuses[calls.length - 1] ?? { status: 204 };
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status });
  };
}

test("postDiscord posts JSON with allowed_mentions that ping nobody", async () => {
  const calls: Call[] = [];
  const result = await postDiscord(WEBHOOK, { content: "hello @everyone <@123>" }, fakeFetch([{ status: 204 }], calls));
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, WEBHOOK);
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    content: "hello @everyone <@123>",
    allowed_mentions: { parse: [] },
  });
});

test("HTTP 429 then 204: waits retry_after and succeeds after one retry", async () => {
  const calls: Call[] = [];
  const began = Date.now();
  const result = await postDiscord(
    WEBHOOK,
    { content: "x" },
    fakeFetch([{ status: 429, body: { retry_after: 0.05 } }, { status: 204 }], calls),
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - began >= 40);
});

test("HTTP 429 twice gives up after the one retry", async () => {
  const calls: Call[] = [];
  const result = await postDiscord(
    WEBHOOK,
    { content: "x" },
    fakeFetch([{ status: 429, body: { retry_after: 0 } }, { status: 429, body: { retry_after: 0 } }], calls),
  );
  assert.deepEqual(result, { ok: false, error: "Discord answered HTTP 429" });
  assert.equal(calls.length, 2);
});

test("a 429 without a readable retry_after waits the default, capped at 30 s, then retries", async (t) => {
  const waits: number[] = [];
  const realSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn: () => void, ms: number) => {
    waits.push(ms);
    return realSetTimeout(fn, 0);
  });
  for (const body of [undefined, { retry_after: "soon" }, { retry_after: 9999 }, { retry_after: -3 }]) {
    const calls: Call[] = [];
    const result = await postDiscord(WEBHOOK, { content: "x" }, fakeFetch([{ status: 429, body }, { status: 204 }], calls));
    assert.deepEqual(result, { ok: true });
  }
  assert.deepEqual(waits, [1000, 1000, 30_000, 1000]);
});

test("HTTP 500 returns an error that does not contain the webhook URL", async () => {
  const calls: Call[] = [];
  const result = await postDiscord(WEBHOOK, { content: "x" }, fakeFetch([{ status: 500, body: { message: WEBHOOK } }], calls));
  assert.deepEqual(result, { ok: false, error: "Discord answered HTTP 500" });
  assert.equal(calls.length, 1);
  assert.ok(!JSON.stringify(result).includes("SECRET"));
});

test("a network error never carries the webhook URL or its token", async () => {
  const boom: typeof fetch = async (input) => {
    throw new TypeError(`fetch failed for ${String(input)} (path /api/webhooks/1234567890/SECRET-token-abc_DEF)`);
  };
  const result = await postDiscord(WEBHOOK, { content: "x" }, boom);
  assert.equal(result.ok, false);
  const text = JSON.stringify(result);
  assert.ok(!text.includes(WEBHOOK));
  assert.ok(!text.includes("SECRET"));
  assert.ok(text.includes("[webhook]"));
});

test("a thrown value that is not an Error, and a URL that does not parse, are handled", async () => {
  const odd: typeof fetch = () => Promise.reject("not-a-url-secret");
  const result = await postDiscord("not-a-url-secret", { content: "x" }, odd);
  assert.deepEqual(result, { ok: false, error: "request failed: [webhook]" });
});

test("the real fetch against a bad URL fails with an error free of the URL", async () => {
  const bad = "http://127.0.0.1:1/api/webhooks/9/TOKEN-xyz";
  const result = await postDiscord(bad, { content: "x" });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes("TOKEN-xyz"));
  assert.ok(!JSON.stringify(result).includes(bad));
});
