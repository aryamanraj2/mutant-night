import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedFakeMutants } from "../src/agents/fake.ts";
import { openRunLog } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";
import { runCrew } from "../src/workflow/night.ts";

const USAGE = "usage: night-shift [--seed-fake <n>]";

function parseSeed(argv: string[]): { ok: true; seed: number | undefined } | { ok: false } {
  if (argv.length === 0) {
    return { ok: true, seed: undefined };
  }
  const n = Number(argv[1]);
  if (argv[0] !== "--seed-fake" || argv.length !== 2 || !Number.isInteger(n) || n < 1) {
    return { ok: false };
  }
  return { ok: true, seed: n };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const parsed = parseSeed(argv);
  if (!parsed.ok) {
    console.error(USAGE);
    return 2;
  }
  const runsDir = env.NIGHT_RUNS_DIR ?? "runs";
  const stepMs = Number(env.FAKE_STEP_MS ?? "0");
  mkdirSync(runsDir, { recursive: true });
  const store = openStore(path.join(runsDir, "state.db"));
  const log = openRunLog(runsDir);
  try {
    if (parsed.seed !== undefined) {
      seedFakeMutants(store, log, parsed.seed);
    }
    const { finished } = await runCrew({ store, log, runsDir, fake: { stepMs } });
    log.append("system", "crew.done", `queue empty: ${finished} finished in this run`);
    return 0;
  } finally {
    log.close();
    store.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
