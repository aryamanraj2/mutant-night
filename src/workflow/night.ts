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
  workflowLoopEdge,
} from "@future-agi/omega-core";
import type { AgentWorkflowCheckpoint, AgentWorkflowRunOutput, JsonValue } from "@future-agi/omega-core";
import type { RunLog } from "../log/runlog.ts";
import { TERMINAL_STATUSES } from "../store/db.ts";
import type { Store } from "../store/db.ts";
import { ROLES, ROLE_TOOLS, roleOfTool } from "./roles.ts";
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
  const { workflow } = defineWorkflow({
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
  });
  // The Auditor sends a rejected test back: round again until its result says not to.
  const loop = workflowLoopEdge("audit", "hunt", { until: { path: "output.content.again", equals: false }, maxPasses: 10 });
  return { ...workflow, edges: [...workflow.edges, loop] };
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
  if (verdict === "sent-back") {
    return {
      from: "auditor",
      to: "hunter",
      message: `auditor → hunter: mutant ${key.slice(0, 8)}: sent back, try again`,
      data: { from: "auditor", to: "hunter", key, verdict },
    };
  }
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
      // hunt and audit check the store's status first, so running an interrupted one again is safe.
      annotations: { idempotent: true },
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

function loggedSendBacks(runsDir: string, key: string): number {
  const file = path.join(runsDir, "events.jsonl");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0) : [];
  return lines
    .map((l) => JSON.parse(l) as { type: string; data: { key?: unknown } })
    .filter((e) => e.type === "audit.sent_back" && e.data.key === key).length;
}

/** A crew killed between store.sendBack and its log line left the event out: write it from the transitions table. */
function repairSendBackLog(deps: CrewDeps, key: string): void {
  const sent = deps.store.history(key).filter((t) => t.from === "auditing" && t.to === "hunting");
  for (let i = loggedSendBacks(deps.runsDir, key); i < sent.length; i++) {
    const reason = sent[i].reason ?? "";
    const gate = Number(/^gate (\d+):/.exec(reason)?.[1] ?? 0);
    deps.log.append("auditor", "audit.sent_back", `mutant ${key.slice(0, 8)}: sent back (${reason})`, {
      key,
      gate,
      reason,
      sendBack: i + 1,
    });
  }
}

/** The audit tool's result, with `again`: the loop edge's exit condition reads it. */
async function auditStep(deps: CrewDeps, key: string): Promise<Record<string, unknown>> {
  const result = asRecord(toJson(await deps.agents.audit(key))) ?? {};
  const again = result.verdict === "sent-back";
  if (again) {
    repairSendBackLog(deps, key);
  }
  return { ...result, again };
}

function buildRunner(
  deps: CrewDeps,
  key: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
): AgentWorkflowRunner {
  const tools = new ToolRegistry();
  registerRoleTool(tools, deps.log, "hunter", "hunt", "Hunter: writes a test for a surviving mutant.", (k) =>
    deps.agents.hunt(k),
  );
  registerRoleTool(tools, deps.log, "auditor", "audit", "Auditor: runs the gates on the Hunter's test.", (k) =>
    auditStep(deps, k),
  );
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const runner = new AgentWorkflowRunner({
    runtime,
    onEvent: checkpointSaver(deps.runsDir, key),
    // The mutant key alone: a restarted crew has to find the journal of the run it interrupted.
    journal: { store: journalStore, runId: key },
  });
  if (toolJournalSource(runner) !== "explicit") {
    throw new Error("OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT: the workflow runner has no explicit tool journal");
  }
  return runner;
}

function outputFailure(output: AgentWorkflowRunOutput): string | undefined {
  if (output.status === "succeeded") {
    return undefined;
  }
  const failed = output.steps.find((s) => s.error !== undefined);
  return failed?.error ?? `workflow ${output.status}`;
}

export async function runUnit(
  deps: CrewDeps,
  key: string,
  journalStore: SqliteOmegaDurableTaskJournalStore,
): Promise<void> {
  if (deps.store.get(key) === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  const runner = buildRunner(deps, key, journalStore);
  const checkpoint = loadCheckpoint(checkpointPath(deps.runsDir, key));
  const workflow = unitWorkflow();
  const input = { input: { key } };
  const output =
    checkpoint === undefined ? await runner.run(workflow, input) : await runner.resume(workflow, input, { checkpoint });
  const failure = outputFailure(output);
  if (failure !== undefined) {
    throw new Error(failure);
  }
  const status = deps.store.get(key)?.status;
  if (status === undefined || !TERMINAL_STATUSES.includes(status)) {
    // A finished workflow cannot move this mutant any more: running it again would spin.
    throw new Error(`workflow finished but mutant ${key} is not terminal: ${status}`);
  }
}

function logRoles(log: RunLog): void {
  const ids = Object.keys(ROLES) as RoleId[];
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
