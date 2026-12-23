import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Night } from "../src/report/night.ts";
import { renderSite } from "../src/site/page.ts";

const ROOT = new URL("../", import.meta.url);

/** The project page, drawn from the night the crew committed in runs/night2/night.json. */
export function buildSite(): string {
  const night = JSON.parse(readFileSync(new URL("runs/night2/night.json", ROOT), "utf8")) as Night;
  return renderSite(night);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = fileURLToPath(new URL("index.html", ROOT));
  writeFileSync(out, buildSite());
  console.log(out);
}
