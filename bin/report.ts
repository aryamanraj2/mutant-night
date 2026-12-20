import { execFile } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildReport } from "../src/report/data.ts";
import type { ReportMutant } from "../src/report/data.ts";
import { renderHtml } from "../src/report/html.ts";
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

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  void argv;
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
    mkdirSync(runsDir, { recursive: true });
    const out = path.join(runsDir, "morning-report.html");
    writeAtomic(out, renderHtml(data));
    console.log(renderTerminal(data));
    console.log(`open ${out}`);
    return 0;
  } finally {
    store.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
