import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REPORT } from "../src/site/guide.ts";
import { readRun, renderSite } from "../src/site/page.ts";
import { reportPage } from "../src/site/report-page.ts";

const ROOT = new URL("../", import.meta.url);

/** The project page, drawn from the night the crew committed in runs/night2/night.json. */
export function buildSite(): string {
  const { night, recount } = readRun(ROOT);
  return renderSite(night, recount);
}

/** The published morning report of the same night, with the lights and the film of today. */
export function buildReportPage(): string {
  return reportPage(readFileSync(new URL(REPORT, ROOT), "utf8"), readRun(ROOT).night);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = fileURLToPath(new URL("index.html", ROOT));
  writeFileSync(out, buildSite());
  writeFileSync(new URL(REPORT, ROOT), buildReportPage());
  console.log(out);
}
