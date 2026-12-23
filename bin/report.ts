import { execFile } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildReport } from "../src/report/data.ts";
import type { ReportData, ReportMutant } from "../src/report/data.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { discordMessage, postDiscord } from "../src/report/discord.ts";
import { renderHtml } from "../src/report/html.ts";
import { buildNight } from "../src/report/night.ts";
import { writeSummary } from "../src/report/summary.ts";
import { renderTerminal } from "../src/report/terminal.ts";
import { openStore } from "../src/store/db.ts";
import type { Mutant } from "../src/store/db.ts";

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** The text of a file at a commit, or undefined when git cannot show it. */
async function gitShow(targetDir: string, commit: string, file: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", targetDir, "show", `${commit}:${file}`], {
      maxBuffer: MAX_FILE_BYTES,
    });
    return stdout;
  } catch {
    return undefined;
  }
}

/** Cuts the mutated range out of the file text. Lines and columns are 1-based, the end column is exclusive. */
export function cutRange(text: string, m: Mutant): string | undefined {
  if (m.endLine === null || m.endColumn === null) {
    return undefined;
  }
  const lines = text.split("\n");
  if (m.line < 1 || m.endLine < m.line || m.endLine > lines.length) {
    return undefined;
  }
  const picked = lines.slice(m.line - 1, m.endLine);
  const last = picked.length - 1;
  // Cut the end first: on a single line the start cut shifts the end column.
  picked[last] = picked[last].slice(0, m.endColumn - 1);
  picked[0] = picked[0].slice(m.column - 1);
  const cut = picked.join(" ").replace(/\s+/g, " ").trim();
  return cut.length > 0 ? cut : undefined;
}

/** Reads each distinct commit:file once, so the report's synchronous lookup needs no further I/O. */
async function loadOriginals(targetDir: string, mutants: Mutant[]): Promise<Map<string, string>> {
  const originals = new Map<string, string>();
  const sources = new Map<string, string | undefined>();
  for (const m of mutants) {
    const id = `${m.commit}:${m.file}`;
    if (!sources.has(id)) {
      sources.set(id, await gitShow(targetDir, m.commit, m.file));
    }
    const text = sources.get(id);
    const cut = text === undefined ? undefined : cutRange(text, m);
    if (cut !== undefined) {
      originals.set(m.key, cut);
    }
  }
  return originals;
}

function writeAtomic(file: string, content: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

interface Flags {
  discord: boolean;
  log: boolean;
}

const USAGE = "usage: node bin/report.ts [--discord] [--log]";

function parseFlags(argv: string[]): Flags | undefined {
  const flags: Flags = { discord: false, log: false };
  for (const arg of argv) {
    if (arg === "--discord") {
      flags.discord = true;
    } else if (arg === "--log") {
      flags.log = true;
    } else {
      return undefined;
    }
  }
  return flags;
}

/** The model spend cap in USD from OMEGA_MAX_RUN_USD (default 2), or undefined when it is not a positive number. */
function parseMaxRunUsd(env: NodeJS.ProcessEnv): number | undefined {
  const value = Number(env.OMEGA_MAX_RUN_USD ?? "2");
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

type DiscordState = "sent" | "failed" | "off";

/** Posts the message when asked. Prints one line that never holds the webhook URL. */
async function deliverDiscord(
  flags: Flags,
  env: NodeJS.ProcessEnv,
  message: { content: string },
): Promise<DiscordState> {
  if (!flags.discord) {
    return "off";
  }
  const url = env.DISCORD_WEBHOOK_URL;
  if (url === undefined || url === "") {
    console.log("discord: DISCORD_WEBHOOK_URL is not set");
    return "off";
  }
  const result = await postDiscord(url, message);
  console.log(result.ok ? "discord: sent" : `discord: failed (${result.error})`);
  return result.ok ? "sent" : "failed";
}

/** The log has one writer: the watchdog passes --log only after the crew has stopped. */
function logWritten(runsDir: string, data: ReportData, extra: Record<string, unknown>): void {
  const log = openRunLog(runsDir);
  try {
    log.append(
      "reporter",
      "report.written",
      `morning report written (${data.counts.accepted} accepted, ${data.needsYou.length} need you)`,
      extra,
    );
  } finally {
    log.close();
  }
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const flags = parseFlags(argv);
  if (flags === undefined) {
    console.error(USAGE);
    return 2;
  }
  const maxRunUsd = parseMaxRunUsd(env);
  if (maxRunUsd === undefined) {
    console.error(`OMEGA_MAX_RUN_USD must be a number greater than 0 (got "${env.OMEGA_MAX_RUN_USD}")`);
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  const dbFile = path.join(runsDir, "state.db");
  if (!existsSync(dbFile)) {
    console.error(`no state.db in ${runsDir}`);
    return 2;
  }
  const store = openStore(dbFile);
  try {
    const targetDir = env.TARGET_DIR;
    const originals =
      targetDir === undefined || targetDir === "" ? new Map<string, string>() : await loadOriginals(targetDir, store.all());
    const data = buildReport(store, path.join(runsDir, "events.jsonl"), {
      original: (m: ReportMutant) => originals.get(m.key),
    });
    const summary = await writeSummary(data, { model: env.OMEGA_MODEL, maxRunUsd });
    if (summary.error !== undefined) {
      console.error(`summary: the model failed, using the fallback (${summary.error})`);
    }
    mkdirSync(runsDir, { recursive: true });
    const out = path.join(runsDir, "morning-report.html");
    const night = buildNight(store, runsDir, { original: (key) => originals.get(key) });
    // The page and the apps read the same numbers, so night.json is written first: whoever sees the page can read it.
    writeAtomic(path.join(runsDir, "night.json"), `${JSON.stringify(night)}\n`);
    writeAtomic(out, renderHtml(data, night, summary.source === "model" ? summary.text : undefined));
    console.log(`${summary.text}\n\n${renderTerminal(data)}`);
    console.log(`open ${out}`);
    const discord = await deliverDiscord(flags, env, discordMessage(data, summary.text, path.resolve(out)));
    if (flags.log) {
      logWritten(runsDir, data, { path: out, summarySource: summary.source, discord });
    }
    return 0;
  } finally {
    store.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
