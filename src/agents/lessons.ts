import { SqliteMemoryStore } from "@future-agi/omega-core";

import type { RunLog } from "../log/runlog.ts";
import type { Mutant, MutantStatus, Store } from "../store/db.ts";

const LESSON_MAX_LENGTH = 1200;
const REPLACEMENT_MAX_LENGTH = 200;
const REJECTION_MAX_LENGTH = 200;
const MAX_REJECTIONS = 5;
const ADDED_MAX_LENGTH = 600;
const RECALL_LIMIT = 3;
const AGENT_ID = "coach";
const FINISHED: readonly MutantStatus[] = ["accepted", "rejected", "stuck"];

export interface LessonDeps {
  store: Store;
  log: RunLog;
  dbPath: string;
  acceptedDiff(m: Mutant): Promise<string>;
}

/** The lines a diff adds. File headers come before the first hunk, so they are not mistaken for added lines. */
function addedLines(diff: string): string {
  const added: string[] = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      added.push(line.slice(1));
    }
  }
  return added.join("\n");
}

/** One lesson from a finished mutant. The ending is kept whole; the rejections get the room that is left. */
export function lessonText(m: Mutant, rejections: string[], acceptedDiff: string): string {
  const head = `${m.mutatorName} in ${m.file} line ${m.line}, replaced with ${JSON.stringify(m.replacement).slice(0, REPLACEMENT_MAX_LENGTH)}.`;
  const end =
    m.status === "accepted"
      ? `The accepted test added:\n${addedLines(acceptedDiff).slice(0, ADDED_MAX_LENGTH)}`
      : "No test was accepted.";
  const listed = rejections
    .slice(0, MAX_REJECTIONS)
    .map((r) => `Rejected: ${r.split("\n")[0].slice(0, REJECTION_MAX_LENGTH)}`)
    .join("\n");
  const room = Math.max(0, LESSON_MAX_LENGTH - head.length - end.length - 2);
  return [head, listed.slice(0, room), end]
    .filter((part) => part !== "")
    .join("\n")
    .slice(0, LESSON_MAX_LENGTH);
}

/** Why the Auditor or Hunter turned a test down, oldest first. */
function rejectionsOf(store: Store, key: string): string[] {
  return store
    .history(key)
    .filter((t) => (t.from === "auditing" && t.to === "hunting") || t.to === "rejected" || t.to === "stuck")
    .flatMap((t) => (t.reason === null ? [] : [t.reason]));
}

async function withMemory<T>(dbPath: string, fn: (memory: SqliteMemoryStore) => Promise<T>): Promise<T> {
  const memory = await SqliteMemoryStore.open(dbPath);
  try {
    return await fn(memory);
  } finally {
    memory.close();
  }
}

async function saveLesson(deps: LessonDeps, memory: SqliteMemoryStore, m: Mutant): Promise<void> {
  const diff = m.status === "accepted" ? await deps.acceptedDiff(m) : "";
  await memory.put({
    scope: "agent",
    agentId: AGENT_ID,
    content: lessonText(m, rejectionsOf(deps.store, m.key), diff),
    importance: 0.8,
    tags: ["lesson", m.mutatorName],
    metadata: { key: m.key, status: m.status },
  });
  deps.log.append("coach", "coach.lesson", `mutant ${m.key.slice(0, 8)}: lesson saved (${m.status})`, {
    key: m.key,
    status: m.status,
  });
}

/** `put` makes its own ids, so only the key in the metadata tells whether a lesson is already there. */
async function saveMissing(deps: LessonDeps, memory: SqliteMemoryStore): Promise<number> {
  const known = new Set((await memory.list("agent")).map((record) => record.metadata?.key));
  const missing = deps.store
    .all()
    .filter((m) => FINISHED.includes(m.status) && !known.has(m.key) && deps.store.sendBacks(m.key) > 0);
  for (const m of missing) {
    await saveLesson(deps, memory, m);
  }
  return missing.length;
}

/** Saves a lesson for every finished, sent-back mutant that has none yet. Returns how many it saved. */
export async function rememberFinished(deps: LessonDeps): Promise<number> {
  return withMemory(deps.dbPath, (memory) => saveMissing(deps, memory));
}

/** The lessons of other mutants closest to this one, best first. */
export async function recallLessons(deps: LessonDeps, m: Mutant): Promise<string[]> {
  await rememberFinished(deps);
  return withMemory(deps.dbPath, async (memory) => {
    const found = await memory.search({
      text: `${m.mutatorName} ${m.file} ${m.replacement}`,
      scopes: ["agent"],
      agentId: AGENT_ID,
      limit: RECALL_LIMIT,
    });
    return found.filter(({ record }) => record.metadata?.key !== m.key).map(({ record }) => record.content);
  });
}

/** `recallLessons` that never fails: a memory failure must not cost the Coach its input. */
export async function lessonsFor(deps: LessonDeps, m: Mutant): Promise<string[]> {
  try {
    return await recallLessons(deps, m);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    deps.log.append("coach", "coach.lessons_skipped", `mutant ${m.key.slice(0, 8)}: no lessons (${reason})`, {
      key: m.key,
      reason,
    });
    return [];
  }
}
