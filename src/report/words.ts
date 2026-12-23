import { clockText } from "./lights.ts";
import type { Light } from "./night.ts";

// Every sentence the page, the notch and the phone share. It goes into night.json, so no app writes its own.

function openText(status: string): string {
  if (status === "auditing") {
    return "A test was written, but its check had not finished when the night ended.";
  }
  if (status === "hunting") {
    return "The Hunter was still on it when the night ended.";
  }
  return status === "rejected" ? "Still open. The Auditor refused its test." : "Still open. The crew never got to it.";
}

function fateOf(light: Omit<Light, "text">, timeZone: string): string {
  if (light.outcome === "caught") {
    const pr = light.pr === null ? "" : `, pull request ${light.pr.split("/").at(-1)}`;
    return light.at === null ? `Caught${pr}.` : `Caught at ${clockText(Date.parse(light.at), timeZone)}${pr}.`;
  }
  if (light.outcome === "open") {
    return openText(light.status);
  }
  return light.why === "judged"
    ? "The Hunter says no test can catch this one. Please check."
    : "The hunt was stopped. Nobody has looked at this one yet.";
}

/** Where a light is and what became of it. */
export function lightText(light: Omit<Light, "text">, timeZone: string): string {
  return `Line ${light.line}. ${fateOf(light, timeZone)}`;
}

/** The sentence the night ends on. */
export function lastLine(caught: number, demo: boolean): string {
  const bugs = `${caught.toLocaleString("en-GB")} ${demo ? "practice " : ""}${caught === 1 ? "bug" : "bugs"}`;
  return caught === 0 ? "No bug was caught this time." : `${bugs} can't come back.`;
}
