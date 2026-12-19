import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Stand-in for `stryker run`: copies the fixture report to argv[2] (relative to cwd).
if (process.env.FAKE_STRYKER_FAIL === "1") {
  console.error("fake-stryker: simulated failure");
  process.exit(3);
}

const target = process.argv[2];
if (target === undefined) {
  console.error("fake-stryker: missing report path");
  process.exit(2);
}
const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "stryker-report.json");
mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
copyFileSync(fixture, path.resolve(target));
