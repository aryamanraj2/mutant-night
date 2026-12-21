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
import { HANDOFFS, ROLES, ROLE_TOOLS, roleOfTool } from "./roles.ts";
import type { RoleId } from "./roles.ts";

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
      toolStep("hunt", "hunt", {
        label: ROLES.hunter.spec.name,
        description: ROLES.hunter.spec.description,
        arguments: { key: "{{input.key}}" },
      }),
      toolStep("audit", "audit", {
        label: ROLES.auditor.spec.name,
        description: ROLES.auditor.spec.description,
        arguments: { key: "{{input.key}}" },
      }),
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

export interface Handoff {
  from: RoleId;
  to: RoleId;
  message: string;
  data: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function huntHandoff(key: string, result: Record<string, unknown>): Handoff | undefined {
  const short = key.slice(0, 8);
  if (result.kind === "stuck") {
    return {
      from: "hunter",
      to: "reporter",
      message: `hunter → reporter: mutant ${short}: stuck, needs you`,
      data: { from: "hunter", to: "reporter", key },
    };
  }
  // The real Hunter says kind "auditing"; the fake one has no kind and just returns its session id.
  const ready = result.kind === "auditing" || (result.kind === undefined && typeof result.sessionId === "string");
  if (!ready) {
    return undefined;
  }
  return {
    from: "hunter",
    to: "auditor",
    message: `hunter → auditor: mutant ${short}: test ready for the gates`,
    data: { from: "hunter", to: "auditor", key },
  };
}

function auditHandoff(key: string, result: Record<string, unknown>): Handoff | undefined {
  const verdict = result.verdict;
  if (verdict !== "accepted" && verdict !== "rejected") {
    return undefined;
  }
  return {
    from: "auditor",
    to: "reporter",
    message: `auditor → reporter: mutant ${key.slice(0, 8)}: ${verdict}`,
    data: { from: "auditor", to: "reporter", key, verdict },
  };
}

/** Maps what a tool step returned to the handoff it implies; an unknown tool or shape gives no handoff. */
export function handoffFor(tool: string, key: string, result: unknown): Handoff | undefined {
  const record = asRecord(result);
  if (record === undefined) {
    return undefined;
  }
  if (tool === "hunt") {
    return huntHandoff(key, record);
  }
  return tool === "audit" ? auditHandoff(key, record) : undefined;
}

/** A tool must be owned by the role that registers it, and that role must list it. */
export function assertToolOwner(name: string, role: RoleId): void {
  if (roleOfTool(name) !== role || !ROLE_TOOLS[role].includes(name)) {
    throw new Error(`tool ${name} does not belong to role ${role}`);
  }
}

function registerRoleTool(
  tools: ToolRegistry,
  log: RunLog,
  role: RoleId,
  name: string,
  description: string,
  run: (key: string) => Promise<unknown>,
): void {
  assertToolOwner(name, role);
  tools.register(
    tool({
      name,
      description,
      inputSchema: { key: "string" },
      execute: async (input) => {
        const key = String(input.key);
        const result = toJson(await run(key));
        // Written after the agent's own events and before the tool result is journaled.
        const handoff = handoffFor(name, key, result);
        if (handoff !== undefined) {
          log.append(handoff.from, "handoff", handoff.message, handoff.data);
        }
        return result;
      },
    }),
  );
}

function buildRunner(
  deps: CrewDeps,
  key: string,
  runId: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
): AgentWorkflowRunner {
  const tools = new ToolRegistry();
  registerRoleTool(tools, deps.log, "hunter", "hunt", "Hunter: writes a test for a surviving mutant.", (k) =>
    deps.agents.hunt(k),
  );
  registerRoleTool(tools, deps.log, "auditor", "audit", "Auditor: runs the gates on the Hunter's test.", (k) =>
    deps.agents.audit(k),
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

function logRoles(log: RunLog): void {
  const ids = HANDOFFS.map((h) => h.from).concat(HANDOFFS[HANDOFFS.length - 1].to);
  const roles = ids.map((id) => ({ id, tools: [...ROLE_TOOLS[id]] }));
  const chain = roles.map((r) => `${r.id} (${r.tools.join(", ")})`).join(" → ");
  log.append("system", "crew.roles", `roles: ${chain}`, { roles });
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
      logRoles(log);
    } else if (done > 0) {
      // Killed after the last unit but before crew.done: the restart still has to show in the timeline.
      log.append("system", "crew.resumed", `picked up again: all ${total} mutants already finished`, {
        done,
        total,
        key: null,
        stage: "finished",
      });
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
