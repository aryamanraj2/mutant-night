import { agent, knownModelPrice, runAgent } from "@future-agi/omega-core";
import type { OmegaAgent, RunAgentOptions } from "@future-agi/omega-core";
import type { ReportData } from "./data.ts";

export interface SummaryOptions {
  model?: string; // OMEGA_MODEL, e.g. bedrock:us.amazon.nova-2-lite-v1:0. Empty or absent: no model call.
  maxRunUsd: number;
  runner?: (prompt: string) => Promise<string>; // test seam: replaces the Omega run
  providers?: RunAgentOptions["providers"]; // test seam: model providers for the real agent path
}

export interface SummaryResult {
  text: string;
  source: "model" | "fallback";
  error?: string;
}

export const MAX_SUMMARY_CHARS = 600;

const MAX_REASONS = 5;
const MAX_REASON_CHARS = 120;
const MAX_SENTENCE_CHARS = 300;
const MAX_ERROR_CHARS = 200;

// A hard spend budget refuses a paid model it has no price for, and Omega has no built-in price for
// Bedrock's Nova models. This ceiling is for such models only: it is deliberately far above any real
// rate, so the cap can only stop a call early, never let one through that would cost more than maxRunUsd.
const PRICE_CEILING = { inputPerMillionUsd: 5, outputPerMillionUsd: 25 };

const REPORTER_INSTRUCTIONS = [
  "You are the Reporter of Mutant Night, an overnight crew that finds weak spots in a test suite and writes tests that close them.",
  "You get the numbers of the night. Write 2 to 4 sentences for the person reading the morning report.",
  "Be honest, plain and a little fun. Mention the rejections and the stuck mutants, not only the wins.",
  "Use only the facts you are given and invent nothing. No markdown headings, no lists.",
  `Write at most ${MAX_SUMMARY_CHARS} characters.`,
].join(" ");

/** Mutants Stryker could not kill: everything that is not killed or a plain error. */
export function survivedCount(data: ReportData): number {
  const c = data.counts;
  return c.survived + c.hunting + c.auditing + c.accepted + c.rejected + c.stuck;
}

export function percentText(value: number | null): string {
  return value === null ? "n/a" : `${value.toFixed(1)}%`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Cuts text to at most max characters, on a word boundary when there is one. */
export function truncateWords(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) {
    return clean;
  }
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

function scoreSentence(data: ReportData): string {
  const { before, after } = data.score;
  if (before === null || after === null) {
    return "No mutant survived the test suite, so the score did not move.";
  }
  return `The mutation score went from ${percentText(before)} to ${percentText(after)}.`;
}

function outcomeSentence(data: ReportData): string {
  const accepted = plural(data.counts.accepted, "new test was", "new tests were");
  const rejected = plural(data.counts.rejected, "attempt was", "attempts were");
  const stuck = plural(data.needsYou.length, "mutant is", "mutants are");
  return `${accepted} accepted, ${rejected} rejected by the Auditor, and ${stuck} stuck and need you.`;
}

function nightSentence(data: ReportData): string {
  const n = data.night;
  return `Insomnia killed the crew ${plural(n.chaosKills, "time", "times")} and ${plural(n.repeatedSteps, "step was", "steps were")} repeated after restarts.`;
}

/** A summary built from the numbers alone: what the report prints when no model is used or it fails. */
export function fallbackSummary(data: ReportData): string {
  return [scoreSentence(data), outcomeSentence(data), nightSentence(data)].join(" ");
}

function promptLines(data: ReportData): string[] {
  const n = data.night;
  const reasons = data.rejections
    .slice(0, MAX_REASONS)
    .map((r) => `- gate ${r.gate}: ${truncateWords(r.reason, MAX_REASON_CHARS)}`);
  const headline = data.scariest === null ? "none" : truncateWords(data.scariest.sentence, MAX_SENTENCE_CHARS);
  return [
    `Scariest sentence: ${headline}`,
    `Mutation score: ${percentText(data.score.before)} before, ${percentText(data.score.after)} after`,
    `Survived Stryker: ${survivedCount(data)}`,
    `Accepted new tests: ${data.counts.accepted}`,
    `Rejected by the Auditor: ${data.counts.rejected}`,
    `Stuck, need a person: ${data.needsYou.length}`,
    `Insomnia kills: ${n.chaosKills}`,
    `Steps repeated after restarts: ${n.repeatedSteps}`,
    `Rejection reasons (${data.rejections.length} in all):`,
    ...(reasons.length > 0 ? reasons : ["- none"]),
  ];
}

export function summaryPrompt(data: ReportData): string {
  return promptLines(data).join("\n");
}

/** The Reporter: the only agent in the project with a model. No provider defaults. */
export function reporterAgent(model: string): OmegaAgent {
  return agent({
    id: "reporter",
    name: "Reporter",
    instructions: REPORTER_INSTRUCTIONS,
    model,
    providerDefaults: false,
  });
}

/** The run options: a hard spend cap that refuses the call when it would go over. */
export function reporterRunOptions(model: string, opts: SummaryOptions): RunAgentOptions {
  const priceTable = knownModelPrice(model) === undefined ? { [model]: PRICE_CEILING } : undefined;
  return {
    spendBudget: { maxRunUsd: opts.maxRunUsd, mode: "block", ...(priceTable === undefined ? {} : { priceTable }) },
    ...(opts.providers === undefined ? {} : { providers: opts.providers }),
  };
}

async function runReporter(model: string, prompt: string, opts: SummaryOptions): Promise<string> {
  const output = await runAgent(reporterAgent(model), prompt, reporterRunOptions(model, opts));
  if (typeof output.content !== "string") {
    throw new TypeError("the model answered with something other than text");
  }
  return output.content;
}

function errorText(err: unknown): string {
  return truncateWords(err instanceof Error ? err.message : String(err), MAX_ERROR_CHARS);
}

/** 2 to 4 sentences in the Reporter's voice. Never throws: any failure returns the fallback. */
export async function writeSummary(data: ReportData, opts: SummaryOptions): Promise<SummaryResult> {
  const model = opts.model ?? "";
  if (model === "") {
    return { text: fallbackSummary(data), source: "fallback" };
  }
  try {
    const prompt = summaryPrompt(data);
    const raw = opts.runner === undefined ? await runReporter(model, prompt, opts) : await opts.runner(prompt);
    const text = truncateWords(raw, MAX_SUMMARY_CHARS);
    if (text === "") {
      throw new Error("the model returned no text");
    }
    return { text, source: "model" };
  } catch (err) {
    return { text: fallbackSummary(data), source: "fallback", error: errorText(err) };
  }
}
