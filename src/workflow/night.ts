import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  SqliteOmegaDurableTaskJournalStore,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolJournalSource,
  toolStep,
} from "@future-agi/omega-core";
import type { AgentWorkflowCheckpoint, AgentWorkflowRunOutput, JsonValue } from "@future-agi/omega-core";
import type { RunLog } from "../log/runlog.ts";
import type { Store } from "../store/db.ts";

export const WORKFLOW_ID = "night-unit";

export interface UnitAgents {
  hunt(key: string): Promise<unknown>; // result must be JSON-serializable
  audit(key: string): Promise<unknown>;
}

export interface CrewDeps {
  store: Store;
  log: RunLog;
  runsDir: string;
  agents: UnitAgents;
}

export function unitWorkflow() {
  return defineWorkflow({
    id: WORKFLOW_ID,
    name: "Night unit",
    steps: [
      inputStep(),
      toolStep("hunt", "hunt", { arguments: { key: "{{input.key}}" } }),
      toolStep("audit", "audit", { arguments: { key: "{{input.key}}" } }),
      outputStep("final", { inputFrom: "nodes.audit.content" }),
    ],
  }).workflow;
}

export function checkpointPath(runsDir: string, key: string): string {
  return path.join(runsDir, "checkpoints", `${key}.json`);
}

export function checkpointSaver(
  runsDir: string,
  key: string,
): (event: { kind: string; workflowRunId?: string; checkpoint?: unknown }) => void {
  const file = checkpointPath(runsDir, key);
  return (event) => {
    if (event.kind !== "workflow.checkpointed") {
      return;
    }
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    const fd = openSync(tmp, "w");
    try {
      writeSync(fd, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  };
}

function loadCheckpoint(file: string): AgentWorkflowCheckpoint | undefined {
  if (!existsSync(file)) {
    return undefined;
  }
  const saved = JSON.parse(readFileSync(file, "utf8")) as { checkpoint: AgentWorkflowCheckpoint };
  return saved.checkpoint;
}

/** Tool results are journaled as JSON: normalize what an agent returned (undefined becomes null). */
function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value) ?? "null");
}

function buildRunner(
  deps: CrewDeps,
  key: string,
  runId: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
): AgentWorkflowRunner {
  const tools = new ToolRegistry();
  tools.register(
    tool({
      name: "hunt",
      description: "Hunter: writes a test for a surviving mutant.",
      inputSchema: { key: "string" },
      execute: async (input) => toJson(await deps.agents.hunt(String(input.key))),
    }),
  );
  tools.register(
    tool({
      name: "audit",
      description: "Auditor: runs the gates on the Hunter's test.",
      inputSchema: { key: "string" },
      execute: async (input) => toJson(await deps.agents.audit(String(input.key))),
    }),
  );
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const runner = new AgentWorkflowRunner({
    runtime,
    onEvent: checkpointSaver(deps.runsDir, key),
    journal: { store: journalStore, runId },
  });
  if (toolJournalSource(runner) !== "explicit") {
    throw new Error("OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: the workflow runner has no explicit tool journal");
  }
  return runner;
}

const INDETERMINATE = "its external effect is indeterminate";

function failureText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function outputFailure(output: AgentWorkflowRunOutput): string | undefined {
  if (output.status === "succeeded") {
    return undefined;
  }
  const failed = output.steps.find((s) => s.error !== undefined);
  return failed?.error ?? `workflow ${output.status}`;
}

async function runAttempt(
  deps: CrewDeps,
  key: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
  runIdSuffix = "",
): Promise<void> {
  const mutant = deps.store.get(key);
  if (mutant === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  const runner = buildRunner(deps, key, `${key}:${mutant.attempts}${runIdSuffix}`, journalStore);
  const checkpoint = loadCheckpoint(checkpointPath(deps.runsDir, key));
  const workflow = unitWorkflow();
  const input = { input: { key } };
  const output =
    checkpoint === undefined ? await runner.run(workflow, input) : await runner.resume(workflow, input, { checkpoint });
  const failure = outputFailure(output);
  if (failure !== undefined) {
    throw new Error(failure);
  }
}

export async function runUnit(
  deps: CrewDeps,
  key: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
): Promise<void> {
  try {
    await runAttempt(deps, key, journalStore);
  } catch (err) {
    const text = failureText(err);
    if (!text.includes(INDETERMINATE)) {
      throw err;
    }
    const mutant = deps.store.get(key);
    deps.log.append(
      "system",
      "unit.indeterminate",
      `mutant ${mutant?.line}: tool step was in flight at the crash, retrying it`,
      { key },
    );
    // `attempts` belongs to the Hunter (it names the Tirion session), so the retry gets its own journal run id.
    await runAttempt(deps, key, journalStore, `:r${Date.now()}`);
  }
}

export async function runCrew(deps: CrewDeps, opts: { maxUnits?: number } = {}): Promise<{ finished: number }> {
  const { store, log, runsDir } = deps;
  mkdirSync(runsDir, { recursive: true });
  const journalStore = await SqliteOmegaDurableTaskJournalStore.open(path.join(runsDir, "journal.db"));
  try {
    const counts = store.countByStatus();
    const done = counts.accepted + counts.rejected + counts.stuck;
    const total = Object.values(counts).reduce((a, b) => a + b, 0) - counts.killed;
    const first = store.nextUnfinished();
    if (first !== undefined) {
      const inFlight = counts.hunting + counts.auditing > 0;
      if (done === 0 && !inFlight) {
        log.append("system", "crew.started", `crew started: ${total} mutants to hunt`);
      } else {
        log.append(
          "system",
          "crew.resumed",
          `picked up again from mutant ${done + 1} of ${total} (stage: ${first.status})`,
          { done, total, key: first.key, stage: first.status },
        );
      }
    }
    let finished = 0;
    const limit = opts.maxUnits ?? Number.POSITIVE_INFINITY;
    for (let next = store.nextUnfinished(); next !== undefined && finished < limit; next = store.nextUnfinished()) {
      log.append("system", "unit.started", `mutant ${next.line}: start (stage: ${next.status})`, {
        key: next.key,
      });
      await runUnit(deps, next.key, journalStore);
      finished++;
    }
    return { finished };
  } finally {
    journalStore.close();
  }
}
