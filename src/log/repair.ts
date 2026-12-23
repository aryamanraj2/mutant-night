import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { Mutant, Store } from "../store/db.ts";
import type { LogEvent, RunLog } from "./runlog.ts";

const NOTE = "(log line restored after a crash)";

/** How many events of each type the log holds for each key. A missing file counts as empty. */
function countLogged(runsDir: string): Map<string, number> {
  const file = path.join(runsDir, "events.jsonl");
  const counts = new Map<string, number>();
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0) : [];
  for (const line of lines) {
    const event = JSON.parse(line) as LogEvent;
    const id = `${event.type}:${String(event.data.key)}`;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** The number of a reason that starts with `gate <n>: `, else 0. */
function gateOf(reason: string): number {
  return Number(/^gate (\d+): /.exec(reason)?.[1] ?? 0);
}

function restoreSendBacks(store: Store, log: RunLog, key: string, logged: number): number {
  const sent = store.history(key).filter((t) => t.from === "auditing" && t.to === "hunting");
  const missing = sent.slice(logged);
  missing.forEach((transition, i) => {
    const reason = transition.reason ?? "";
    log.append("auditor", "audit.sent_back", `mutant ${key.slice(0, 8)}: sent back (${reason}) ${NOTE}`, {
      key,
      gate: gateOf(reason),
      reason,
      sendBack: logged + i + 1,
      restored: true,
    });
  });
  return missing.length;
}

interface FinalLine {
  agent: string;
  type: string;
  text: string;
  data: Record<string, unknown>;
}

/** The log line a finished mutant must have; none for a status that needs no line of its own. */
function finalLine(m: Mutant): FinalLine | undefined {
  const reason = m.reason ?? "";
  if (m.status === "accepted") {
    // No `merged` field: whether the pull request was merged cannot be known here.
    const pr = m.prUrl === null ? {} : { prUrl: m.prUrl };
    return { agent: "auditor", type: "audit.accepted", text: "accepted", data: pr };
  }
  if (m.status === "rejected") {
    return { agent: "auditor", type: "audit.rejected", text: `rejected (${reason})`, data: { gate: gateOf(reason), reason } };
  }
  if (m.status === "stuck") {
    return { agent: "hunter", type: "hunt.stuck", text: `stuck: ${reason}`, data: { reason } };
  }
  return undefined;
}

function restoreFinal(log: RunLog, m: Mutant, logged: Map<string, number>): number {
  const line = finalLine(m);
  if (line === undefined || logged.has(`${line.type}:${m.key}`)) {
    return 0;
  }
  const message = `mutant ${m.key.slice(0, 8)}: ${line.text} ${NOTE}`;
  log.append(line.agent, line.type, message, { key: m.key, ...line.data, restored: true });
  return 1;
}

/**
 * The store is written before the log, so a crash between the two loses a line. Append one event for each status
 * change the log lacks and return how many were appended. Never writes to the store.
 */
export function repairLog(store: Store, log: RunLog, runsDir: string): number {
  const logged = countLogged(runsDir);
  let appended = 0;
  for (const m of store.all()) {
    appended += restoreSendBacks(store, log, m.key, logged.get(`audit.sent_back:${m.key}`) ?? 0);
    appended += restoreFinal(log, m, logged);
  }
  return appended;
}
