import type { ReportData } from "./data.ts";

function percent(value: number | null): string {
  return value === null ? "n/a" : `${value.toFixed(1)}%`;
}

function logLine(data: ReportData): string {
  const log = data.log;
  if (log.ok && log.head !== null) {
    return `Run log verified: ${log.events} events, head ${log.head.slice(0, 12)}`;
  }
  return `Run log NOT verified: ${log.error ?? "unknown error"}`;
}

export function renderTerminal(data: ReportData): string {
  const c = data.counts;
  const survived = c.survived + c.hunting + c.auditing + c.accepted + c.rejected + c.stuck;
  const open = c.survived + c.hunting + c.auditing;
  const n = data.night;
  const headline =
    data.scariest === null ? "No mutant survived the test suite, so there is nothing to report." : data.scariest.sentence;
  const lines = [
    headline,
    "",
    `Mutation score: ${percent(data.score.before)} -> ${percent(data.score.after)}`,
    `Survived: ${survived}  Killed by new tests: ${c.accepted}  Stuck: ${c.stuck}  Rejected: ${c.rejected}  Still open: ${open}`,
    `Insomnia killed the crew ${n.chaosKills} times. Steps repeated after restarts: ${n.repeatedSteps}.`,
    `Restarts: ${n.restarts}  Resumes: ${n.resumes}  Orphaned Tirions killed: ${n.orphansKilled}`,
    `Needs you: ${data.needsYou.length}`,
    `Auditor rejections: ${data.rejections.length}`,
    `Sent back to the Hunter: ${n.sentBack}`,
    `Briefs from the Coach: ${n.coached}`,
    `Lessons the Coach saved: ${n.lessons}`,
    `Merged after the quality gate passed: ${n.merged}`,
    logLine(data),
  ];
  return lines.join("\n");
}
