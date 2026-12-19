import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runSaboteur } from "../src/agents/saboteur.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

const USAGE = "usage: saboteur --target <dir> --repo <owner/name> --file <path> [--report <path>]";

interface CliArgs {
  target: string;
  repo: string;
  file: string;
  report: string | undefined;
}

function parseCli(argv: string[]): CliArgs | undefined {
  let values: { target?: string; repo?: string; file?: string; report?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        target: { type: "string" },
        repo: { type: "string" },
        file: { type: "string" },
        report: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    console.error((err as Error).message);
    return undefined;
  }
  if (!values.target || !values.repo || !values.file) {
    return undefined;
  }
  return { target: values.target, repo: values.repo, file: values.file, report: values.report };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const args = parseCli(argv);
  if (args === undefined) {
    console.error(USAGE);
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  mkdirSync(runsDir, { recursive: true });
  const store = openStore(path.join(runsDir, "state.db"));
  const log = openRunLog(runsDir);
  try {
    const result = await runSaboteur(store, log, {
      targetDir: path.resolve(args.target),
      repo: args.repo,
      file: args.file,
      reportPath: args.report,
      runsDir,
    });
    console.log(JSON.stringify(result));
    return 0;
  } finally {
    log.close();
    store.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
