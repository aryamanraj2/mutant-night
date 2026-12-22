import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { MutantInput, Store } from "../store/db.ts";
import type { RunLog } from "../log/runlog.ts";
import type { UnitAgents } from "../workflow/night.ts";
import { COACH_MODEL_ID, coachInput, logBrief } from "./coach.ts";
import { lessonsFor } from "./lessons.ts";
import type { LessonDeps } from "./lessons.ts";

export const FAKE_BRIEF = "Call the function with an empty input and assert the exact result.";

export interface FakeOptions {
  stepMs: number;
  /** Every mutant whose line is a multiple of this is sent back once by the fake Auditor. */
  sendBackEvery?: number;
  coach?: boolean;
  /** Where the fake Coach keeps its lessons; without it, it works without memory. */
  runsDir?: string;
}

const FAKE_ACCEPTED_DIFF = "@@ -0,0 +1 @@\n+assert.equal(fake(''), 0);\n";

function sendsBack(line: number, opts: FakeOptions): boolean {
  return opts.sendBackEvery !== undefined && line % opts.sendBackEvery === 0;
}

export function fakeAgents(store: Store, log: RunLog, opts: FakeOptions): UnitAgents {
  return {
    hunt: (key, brief) => fakeHunt(store, log, key, opts, brief),
    audit: (key) => fakeAudit(store, log, key, opts),
    ...(opts.coach === true ? { coach: fakeCoach(store, log, opts.runsDir) } : {}),
  };
}

/** Answers with a fixed text and starts no process. */
function fakeCoach(store: Store, log: RunLog, runsDir?: string): NonNullable<UnitAgents["coach"]> {
  const lessonDeps: LessonDeps | undefined =
    runsDir === undefined
      ? undefined
      : { store, log, dbPath: path.join(runsDir, "lessons.db"), acceptedDiff: async () => FAKE_ACCEPTED_DIFF };
  return {
    provider: (key) => ({
      id: COACH_MODEL_ID,
      supports: ["text"],
      async generate() {
        logBrief(log, key, FAKE_BRIEF);
        return { content: FAKE_BRIEF };
      },
    }),
    input: async (key) => {
      const mutant = requireMutant(store, key);
      const lessons = lessonDeps === undefined ? [] : await lessonsFor(lessonDeps, mutant);
      return coachInput(mutant, mutant.reason ?? "", "fake rejected test", "fake source line", lessons);
    },
  };
}

export function fakeMutantInput(i: number): MutantInput {
  return {
    repo: "fake/repo",
    commit: "fake",
    file: "src/fake.js",
    line: i,
    column: 1,
    mutatorName: "FakeMutator",
    replacement: "x",
  };
}

/** Fake Saboteur: leaves n mutants in `survived`, doing only the transitions still missing. */
export function seedFakeMutants(store: Store, log: RunLog, n: number): void {
  for (let i = 1; i <= n; i++) {
    const key = store.enqueue(fakeMutantInput(i)).key;
    if (store.get(key)?.status === "queued") {
      store.transition(key, "tested");
    }
    if (store.get(key)?.status === "tested") {
      store.transition(key, "survived");
    }
  }
  log.append("saboteur", "scan.done", `fake scan: ${n} mutants, ${n} survived`, {
    total: n,
    survived: n,
  });
}

function requireMutant(store: Store, key: string) {
  const mutant = store.get(key);
  if (mutant === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  return mutant;
}

export async function fakeHunt(
  store: Store,
  log: RunLog,
  key: string,
  opts: FakeOptions,
  brief?: string,
): Promise<{ key: string; sessionId: string }> {
  const result = { key, sessionId: "fake-" + key.slice(0, 8) };
  const mutant = requireMutant(store, key);
  if (mutant.status === "survived") {
    store.transition(key, "hunting");
  } else if (mutant.status !== "hunting") {
    return result;
  }
  const again = sendsBack(mutant.line, opts);
  if (again && mutant.attempts === 0) {
    store.bumpAttempts(key);
  }
  await sleep(opts.stepMs);
  if (again) {
    // Like the real Hunter, so that `hunting` in the audit step can only mean "already sent back".
    store.transition(key, "auditing");
  }
  log.append("hunter", "hunt.done", `mutant ${mutant.line}: fake test written`, { key, ...(brief === undefined ? {} : { brief }) });
  return result;
}

export async function fakeAudit(
  store: Store,
  log: RunLog,
  key: string,
  opts: FakeOptions,
): Promise<{ key: string; verdict: "accepted" | "sent-back" }> {
  const result = { key, verdict: "accepted" as const };
  const sentBack = { key, verdict: "sent-back" as const };
  const mutant = requireMutant(store, key);
  const again = sendsBack(mutant.line, opts);
  if (mutant.status === "hunting" && again) {
    return sentBack;
  }
  if (mutant.status === "hunting") {
    store.transition(key, "auditing");
  } else if (mutant.status !== "auditing") {
    return result;
  }
  await sleep(opts.stepMs);
  if (again && store.sendBacks(key) === 0) {
    const reason = "gate 4: fake gates: sent back once";
    store.sendBack(key, reason);
    log.append("auditor", "audit.sent_back", `mutant ${mutant.line}: sent back (${reason})`, {
      key,
      gate: 4,
      reason,
      sendBack: 1,
    });
    return sentBack;
  }
  store.transition(key, "accepted");
  log.append("auditor", "audit.accepted", `mutant ${mutant.line}: accepted (fake gates)`, { key });
  return result;
}
