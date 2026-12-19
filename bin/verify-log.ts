import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyFile } from "../src/log/runlog.ts";

export function main(argv: string[], out: (line: string) => void): number {
  const file = argv[0] ?? "runs/events.jsonl";
  if (!existsSync(file)) {
    out(`no log at ${file}`);
    return 2;
  }
  const result = verifyFile(file);
  if (result.ok) {
    out(`OK ${result.count} events, head ${result.headHash}`);
    return 0;
  }
  out(
    `BROKEN at line ${result.line}: ${result.reason} (${result.count} events verified before it)`,
  );
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), console.log);
}
