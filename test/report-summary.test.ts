import assert from "node:assert/strict";
import { test } from "node:test";
import { createProviderFromModel, knownModelPrice } from "@future-agi/omega-core";
import type { ModelProvider } from "@future-agi/omega-core";
import { scriptedModel } from "@future-agi/omega-core/testing";
import type { ReportData } from "../src/report/data.ts";
import {
  MAX_SUMMARY_CHARS,
  fallbackSummary,
  reporterAgent,
  reporterRunOptions,
  summaryPrompt,
  truncateWords,
  writeSummary,
} from "../src/report/summary.ts";
import type { MutantStatus } from "../src/store/db.ts";

function emptyCounts(): Record<MutantStatus, number> {
  return { queued: 0, tested: 0, killed: 0, survived: 0, hunting: 0, auditing: 0, accepted: 0, rejected: 0, stuck: 0 };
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

function busyNight(): ReportData {
  return report({
    score: { before: 62.5, after: 87.5 },
    counts: { ...emptyCounts(), killed: 30, accepted: 5, rejected: 2, stuck: 1, survived: 4 },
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
      sentence: "If anyone changed line 7 of lib/a.js, every test would still have passed.",
      fixedAt: null,
    },
    rejections: [
      { key: "k1", short: "k1", gate: 4, reason: "touched production code", at: "2026-12-20T02:00:00.000Z" },
      { key: "k2", short: "k2", gate: 2, reason: "the new test also passes on the mutant", at: "2026-12-20T02:10:00.000Z" },
    ],
    needsYou: [
      {
        key: "s".repeat(64),
        short: "ssssssss",
        file: "lib/b.js",
        line: 3,
        column: 1,
        mutatorName: "M",
        replacement: "x",
        status: "stuck",
        reason: "Tirion gave up",
        prUrl: null,
        attempts: 3,
      },
    ],
    night: { chaosKills: 4, restarts: 0, resumes: 4, orphansKilled: 1, repeatedSteps: 1, sentBack: 0, coached: 0, lessons: 0, merged: 0, ended: "watchdog.done" },
  });
}

test("fallbackSummary is built from the numbers, with singular and plural wording", () => {
  const text = fallbackSummary(busyNight());
  assert.ok(text.includes("went from 62.5% to 87.5%"));
  assert.ok(text.includes("5 new tests were accepted, 2 attempts were rejected by the Auditor, and 1 mutant is stuck and need you."));
  assert.ok(text.includes("Insomnia killed the crew 4 times and 1 step was repeated after restarts."));

  const empty = fallbackSummary(report());
  assert.ok(empty.includes("No mutant survived the test suite"));
  assert.ok(empty.includes("0 new tests were accepted, 0 attempts were rejected"));
  assert.ok(empty.includes("Insomnia killed the crew 0 times and 0 steps were repeated"));

  const one = fallbackSummary(report({ counts: { ...emptyCounts(), accepted: 1, rejected: 1 }, night: { ...busyNight().night, chaosKills: 1, repeatedSteps: 2 } }));
  assert.ok(one.includes("1 new test was accepted, 1 attempt was rejected"));
  assert.ok(one.includes("1 time and 2 steps were repeated"));
});

test("truncateWords cuts on a word boundary and leaves short text alone", () => {
  assert.equal(truncateWords("  short text  ", 50), "short text");
  assert.equal(truncateWords("alpha beta gamma", 12), "alpha beta");
  assert.equal(truncateWords("alphabetagamma", 5), "alpha");
});

test("the prompt hands over numbers and short strings only", () => {
  const prompt = summaryPrompt(busyNight());
  assert.ok(prompt.includes("Scariest sentence: If anyone changed line 7"));
  assert.ok(prompt.includes("Mutation score: 62.5% before, 87.5% after"));
  assert.ok(prompt.includes("Survived Stryker: 12"));
  assert.ok(prompt.includes("Accepted new tests: 5"));
  assert.ok(prompt.includes("Rejected by the Auditor: 2"));
  assert.ok(prompt.includes("Stuck, need a person: 1"));
  assert.ok(prompt.includes("Insomnia kills: 4"));
  assert.ok(prompt.includes("Steps repeated after restarts: 1"));
  assert.ok(prompt.includes("- gate 4: touched production code"));
  assert.ok(!prompt.includes("a".repeat(64)));

  const quiet = summaryPrompt(report());
  assert.ok(quiet.includes("Scariest sentence: none"));
  assert.ok(quiet.includes("- none"));
  assert.ok(quiet.includes("Mutation score: n/a before, n/a after"));
});

test("the prompt keeps a long reason and a long list short", () => {
  const rejections = Array.from({ length: 20 }, (_, i) => ({
    key: `k${i}`,
    short: `k${i}`,
    gate: 3,
    reason: "x".repeat(500),
    at: "2026-12-20T02:00:00.000Z",
  }));
  const prompt = summaryPrompt(report({ rejections }));
  assert.ok(prompt.includes("(20 in all)"));
  assert.equal(prompt.split("\n- gate 3").length - 1, 5);
  assert.ok(prompt.length < 1500);
});

test("the model path: the runner's text comes back, with the prompt it was given", async () => {
  const seen: string[] = [];
  const result = await writeSummary(busyNight(), {
    model: "fake:model",
    maxRunUsd: 1,
    runner: async (prompt) => {
      seen.push(prompt);
      return "  A good night, with two rejections and one stuck mutant.  ";
    },
  });
  assert.deepEqual(result, { text: "A good night, with two rejections and one stuck mutant.", source: "model" });
  assert.deepEqual(seen, [summaryPrompt(busyNight())]);
});

test("a long answer is cut at 600 characters on a word boundary", async () => {
  const long = "word ".repeat(300);
  const result = await writeSummary(busyNight(), { model: "fake:model", maxRunUsd: 1, runner: async () => long });
  assert.equal(result.source, "model");
  assert.ok(result.text.length <= MAX_SUMMARY_CHARS);
  assert.ok(result.text.length > MAX_SUMMARY_CHARS - 5);
  assert.ok(result.text.endsWith("word"));
});

test("a throwing runner gives the fallback and the error", async () => {
  const result = await writeSummary(busyNight(), {
    model: "fake:model",
    maxRunUsd: 1,
    runner: async () => {
      throw new Error("ThrottlingException: Too many tokens per day");
    },
  });
  assert.equal(result.source, "fallback");
  assert.equal(result.text, fallbackSummary(busyNight()));
  assert.equal(result.error, "ThrottlingException: Too many tokens per day");
});

test("a runner that throws something that is not an Error still gives the fallback", async () => {
  const result = await writeSummary(report(), {
    model: "fake:model",
    maxRunUsd: 1,
    runner: () => Promise.reject("plain string"),
  });
  assert.equal(result.source, "fallback");
  assert.equal(result.error, "plain string");
});

test("an empty answer gives the fallback", async () => {
  const result = await writeSummary(report(), { model: "fake:model", maxRunUsd: 1, runner: async () => "   " });
  assert.equal(result.source, "fallback");
  assert.equal(result.error, "the model returned no text");
});

test("no model means no model call", async () => {
  let calls = 0;
  const runner = async (): Promise<string> => {
    calls++;
    return "never";
  };
  for (const model of [undefined, ""]) {
    const result = await writeSummary(busyNight(), { model, maxRunUsd: 1, runner });
    assert.deepEqual(result, { text: fallbackSummary(busyNight()), source: "fallback" });
  }
  assert.equal(calls, 0);
});

test("the Reporter agent has no provider defaults and the run has a blocking spend cap", () => {
  const reporter = reporterAgent("bedrock:us.amazon.nova-2-lite-v1:0");
  assert.equal(reporter.spec.id, "reporter");
  assert.equal(reporter.spec.name, "Reporter");
  assert.equal(reporter.spec.model, "bedrock:us.amazon.nova-2-lite-v1:0");
  assert.equal(reporter.providerDefaults, false);

  const options = reporterRunOptions("bedrock:us.amazon.nova-2-lite-v1:0", { maxRunUsd: 0.5 });
  assert.equal(options.spendBudget?.maxRunUsd, 0.5);
  assert.equal(options.spendBudget?.mode, "block");
  // Omega has no price for Nova, and a blocking budget refuses a model it cannot price.
  assert.equal(knownModelPrice("bedrock:us.amazon.nova-2-lite-v1:0"), undefined);
  assert.ok(options.spendBudget?.priceTable?.["bedrock:us.amazon.nova-2-lite-v1:0"] !== undefined);
  assert.equal(options.providers, undefined);
});

// A scripted model that a hard spend budget accepts: it says it honors the output cap.
function budgetedModel(turns: Parameters<typeof scriptedModel>[0]["turns"]) {
  return scriptedModel({
    id: "scripted:reporter",
    turns,
    honorsMaxOutputTokens: true,
    hardBudget: { estimateInputTokens: () => 100 },
  });
}

test("the real agent and runAgent path: scripted model, prompt sent, answer returned", async () => {
  const model = budgetedModel(["The crew had a rough night but finished."]);
  const result = await writeSummary(busyNight(), { model: model.id, maxRunUsd: 2, providers: [model] });
  assert.deepEqual(result, { text: "The crew had a rough night but finished.", source: "model" });
  assert.equal(model.calls, 1);
  const sent = JSON.stringify(model.requests[0].messages);
  assert.ok(sent.includes("Mutation score: 62.5% before"));
  assert.ok(sent.includes("You are the Reporter of Mutant Night"));
});

test("the spend cap is enforced before the call: a tiny cap gives the fallback and no model call", async () => {
  const model = budgetedModel(["never said"]);
  const result = await writeSummary(busyNight(), { model: model.id, maxRunUsd: 0.000000001, providers: [model] });
  assert.equal(result.source, "fallback");
  assert.equal(result.text, fallbackSummary(busyNight()));
  assert.match(result.error ?? "", /budget|spend/i);
  assert.equal(model.calls, 0);
});

test("a model answer that is not text gives the fallback", async () => {
  const model = budgetedModel([{ content: [{ type: "text", text: "in parts" }] }]);
  const result = await writeSummary(busyNight(), { model: model.id, maxRunUsd: 2, providers: [model] });
  assert.equal(result.source, "fallback");
  assert.equal(result.error, "the model answered with something other than text");
});

test("a failing provider gives the fallback", async () => {
  const model = budgetedModel([new Error("provider is down")]);
  const result = await writeSummary(busyNight(), { model: model.id, maxRunUsd: 2, providers: [model] });
  assert.equal(result.source, "fallback");
  assert.match(result.error ?? "", /provider is down/);
});

test("a bedrock: model string resolves to Omega's Bedrock provider with fake credentials and no network", async () => {
  const requests: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    requests.push(String(input));
    return new Response(
      JSON.stringify({
        output: { message: { role: "assistant", content: [{ text: "Nova says: a decent night." }] } },
        stopReason: "end_turn",
        usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const spec = "bedrock:us.amazon.nova-2-lite-v1:0";
  const provider = createProviderFromModel(spec, {
    providerDefaults: false,
    fetch: fakeFetch,
    env: { AWS_REGION: "us-east-2", AWS_ACCESS_KEY_ID: "AKIAFAKEFAKEFAKE", AWS_SECRET_ACCESS_KEY: "fake-secret" },
  });
  assert.equal(provider.id, spec);

  // The whole path: the agent names the bedrock: model, the run is under the spend cap, and the call goes to
  // Bedrock's Converse API. The wrapper only turns streaming off: the fake answers one JSON body, not AWS event-stream frames.
  const unary: ModelProvider = {
    id: provider.id,
    supports: provider.supports,
    billing: provider.billing,
    billingSource: provider.billingSource,
    honorsMaxOutputTokens: provider.honorsMaxOutputTokens,
    hardBudget: provider.hardBudget,
    generate: (request) => provider.generate(request),
  };
  const result = await writeSummary(busyNight(), { model: spec, maxRunUsd: 2, providers: [unary] });
  assert.deepEqual(result, { text: "Nova says: a decent night.", source: "model" });
  assert.deepEqual(requests, [
    "https://bedrock-runtime.us-east-2.amazonaws.com/model/us.amazon.nova-2-lite-v1%3A0/converse",
  ]);
});
