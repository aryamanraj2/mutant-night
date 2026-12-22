import { coachAgent } from "../agents/coach.ts";

export type RoleId = "saboteur" | "hunter" | "auditor" | "coach" | "reporter";

/** Only the tools the workflow really registers. */
export const ROLE_TOOLS: Readonly<Record<RoleId, readonly string[]>> = {
  saboteur: [],
  hunter: ["hunt"],
  auditor: ["audit"],
  coach: [],
  reporter: [],
};

export interface RoleCard {
  id: RoleId;
  name: string;
  description: string;
  tools: readonly string[];
}

function card(id: RoleId, name: string, description: string): RoleCard {
  return { id, name, description, tools: ROLE_TOOLS[id] };
}

/** The crew's roles. Only the Coach is an agent with a model; the others are plain cards, as nothing sends them to one. */
export const ROLES: Readonly<Record<RoleId, RoleCard>> = {
  saboteur: card("saboteur", "Saboteur", "Runs Stryker on the target and queues the mutants that survive."),
  hunter: card("hunter", "Hunter", "Hands one surviving mutant to Tirion and gets back a test that kills it."),
  auditor: card("auditor", "Auditor", "Runs the deterministic gates on the Hunter's test and gives the verdict."),
  coach: card("coach", coachAgent.spec.name, coachAgent.spec.description ?? ""),
  reporter: card("reporter", "Reporter", "Reads the store and the run log and writes the morning report."),
};

export const HANDOFFS: ReadonlyArray<{ from: RoleId; to: RoleId; when: string }> = [
  { from: "saboteur", to: "hunter", when: "a mutant survived Stryker" },
  { from: "hunter", to: "auditor", when: "Tirion wrote a test" },
  { from: "auditor", to: "reporter", when: "the gates gave a verdict" },
  { from: "auditor", to: "hunter", when: "a gate failed and a try is left" },
  { from: "auditor", to: "coach", when: "a gate failed, a try is left and the Coach is on" },
  { from: "coach", to: "hunter", when: "the Coach wrote its brief, or gave none" },
];

const ROLE_IDS: readonly RoleId[] = ["saboteur", "hunter", "auditor", "coach", "reporter"];

export function roleOfTool(toolName: string): RoleId {
  const role = ROLE_IDS.find((id) => ROLE_TOOLS[id].includes(toolName));
  if (role === undefined) {
    throw new Error(`no role owns the tool: ${toolName}`);
  }
  return role;
}
