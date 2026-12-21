import type { ReportData } from "./data.ts";
import { percentText, survivedCount, truncateWords } from "./summary.ts";

export const DISCORD_LIMIT = 2000;
const MAX_PR_LINKS = 5;
const MAX_RETRY_SECONDS = 30;
const DEFAULT_RETRY_SECONDS = 1;
const MS_PER_SECOND = 1000;
const REDACTED = "[webhook]";

export type DiscordResult = { ok: true } | { ok: false; error: string };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function prLines(data: ReportData, count: number): string[] {
  const urls = data.accepted.flatMap((m) => (m.prUrl === null ? [] : [m.prUrl]));
  const shown = urls.slice(0, count);
  if (shown.length === 0) {
    return [];
  }
  const more = urls.length - shown.length;
  return ["Pull requests:", ...shown.map((url) => `- ${url}`), ...(more > 0 ? [`and ${more} more in the report`] : [])];
}

function factLines(data: ReportData): string[] {
  const c = data.counts;
  const n = data.night;
  return [
    `Mutation score: ${percentText(data.score.before)} → ${percentText(data.score.after)}`,
    `Survived: ${survivedCount(data)}, killed by new tests: ${c.accepted}, rejected: ${c.rejected}, stuck: ${c.stuck}`,
    `Insomnia killed the crew ${plural(n.chaosKills, "time", "times")}; steps repeated after restarts: ${n.repeatedSteps}`,
    `Needs you: ${data.needsYou.length}`,
  ];
}

function compose(summary: string, facts: string[], prs: string[], reportPath: string): string {
  return [summary, "", ...facts, ...(prs.length > 0 ? ["", ...prs] : []), "", `Full report: ${reportPath}`].join("\n");
}

/** The Discord message: at most 2000 characters. The PR list is cut first, the summary last. */
export function discordMessage(data: ReportData, summary: string, reportPath: string): { content: string } {
  const facts = factLines(data);
  for (let count = MAX_PR_LINKS; count >= 0; count--) {
    const content = compose(summary, facts, prLines(data, count), reportPath);
    if (content.length <= DISCORD_LIMIT) {
      return { content };
    }
  }
  const bare = compose("", facts, [], reportPath);
  const room = Math.max(0, DISCORD_LIMIT - bare.length);
  return { content: compose(truncateWords(summary, room), facts, [], reportPath).slice(0, DISCORD_LIMIT) };
}

/** The error text with every trace of the webhook URL (whole or its path) removed: the URL is a secret. */
function scrub(text: string, webhookUrl: string): string {
  let clean = text.replaceAll(webhookUrl, REDACTED);
  try {
    const { pathname } = new URL(webhookUrl);
    if (pathname.length > 1) {
      clean = clean.replaceAll(pathname, REDACTED);
    }
  } catch {
    // A URL that does not parse has no separate path to hide; the whole-URL replacement above is all there is.
  }
  return clean;
}

function failure(err: unknown, webhookUrl: string): DiscordResult {
  const text = err instanceof Error ? err.message : String(err);
  return { ok: false, error: scrub(`request failed: ${text}`, webhookUrl).slice(0, 200) };
}

async function retryAfterMs(res: Response): Promise<number> {
  let seconds = DEFAULT_RETRY_SECONDS;
  try {
    const body: unknown = await res.json();
    const value = body !== null && typeof body === "object" ? (body as Record<string, unknown>).retry_after : undefined;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      seconds = value;
    }
  } catch {
    // No readable body: wait the default.
  }
  return Math.min(seconds, MAX_RETRY_SECONDS) * MS_PER_SECOND;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function send(webhookUrl: string, body: { content: string }, fetchImpl: typeof fetch): Promise<Response> {
  return fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: body.content, allowed_mentions: { parse: [] } }),
  });
}

/** Posts one message. Never throws and never puts the webhook URL in its result. */
export async function postDiscord(
  webhookUrl: string,
  body: { content: string },
  fetchImpl: typeof fetch = fetch,
): Promise<DiscordResult> {
  try {
    let res = await send(webhookUrl, body, fetchImpl);
    if (res.status === 429) {
      await wait(await retryAfterMs(res));
      res = await send(webhookUrl, body, fetchImpl);
    }
    return res.ok ? { ok: true } : { ok: false, error: `Discord answered HTTP ${res.status}` };
  } catch (err) {
    return failure(err, webhookUrl);
  }
}
