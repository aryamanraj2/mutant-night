import { fileURLToPath } from "node:url";
import { watchNight } from "../src/report/live.ts";

const POLL_MS = 250;

export interface FeedIo {
  write: (line: string) => void;
  /** Resolves when the reader has gone away. */
  gone: Promise<void>;
}

/** Prints the state of the night as one JSON line, and again whenever it changes. */
export async function main(env: NodeJS.ProcessEnv, io: FeedIo): Promise<number> {
  const read = watchNight(env.NIGHT_RUNS_DIR ?? "runs");
  let last = "";
  const tick = (): void => {
    const line = JSON.stringify(read());
    if (line !== last) {
      last = line;
      io.write(`${line}\n`);
    }
  };
  tick();
  const timer = setInterval(tick, POLL_MS);
  await io.gone;
  clearInterval(timer);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The notch app holds the other end of stdin. When it quits or crashes, stdin ends and so does this.
  const gone = new Promise<void>((resolve) => {
    process.stdin.on("end", resolve).on("error", () => resolve()).resume();
    process.stdout.on("error", () => resolve());
  });
  process.exitCode = await main(process.env, { write: (line) => process.stdout.write(line), gone });
}
