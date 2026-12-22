import { agent } from "@future-agi/omega-core";
import type { OmegaAgent } from "@future-agi/omega-core";

export type RoleId = "saboteur" | "hunter" | "auditor" | "reporter";

export const ROLE_TOOLS: Readonly<Record<RoleId, readonly string[]>> = {
  saboteur: ["sabotage"],
  hunter: ["hunt"],
  auditor: ["audit"],
  reporter: ["report"],
};

/** The crew's roles. No role has a model: the Hunter's work is Tirion's and the Auditor is a deterministic gate. */
export const ROLES: Readonly<Record<RoleId, OmegaAgent>> = {
  saboteur: agent({
    id: "saboteur",
    name: "Saboteur",
    description: "Runs Stryker on the target and queues the mutants that survive.",
    instructions:
      "You run Stryker on the target repository and record which mutants survive. " +
      "You only run Stryker: you never edit source or tests, and you never write a test yourself.",
    tools: ROLE_TOOLS.saboteur,
  }),
  hunter: agent({
    id: "hunter",
    name: "Hunter",
    description: "Hands one surviving mutant to Tirion and gets back a test that kills it.",
    instructions:
      "You take one surviving mutant and have Tirion write a test that kills it. " +
      "You only add tests, and only through Tirion: you never change production code and never write a test yourself.",
    tools: ROLE_TOOLS.hunter,
  }),
  auditor: agent({
    id: "auditor",
    name: "Auditor",
    description: "Runs the deterministic gates on the Hunter's test and gives the verdict.",
    instructions:
      "You run the gates on the Hunter's test and report the verdict they give. " +
      "You never trust a model's opinion. You reject any production-code change, any cheating pattern, " +
      "and anything SonarQube does not pass.",
    tools: ROLE_TOOLS.auditor,
  }),
  reporter: agent({
    id: "reporter",
    name: "Reporter",
    description: "Reads the store and the run log and writes the morning report.",
    instructions:
      "You read the mutant store and the run log and write the morning report. " +
      "You only read: you never change the store, the log, or any repository.",
    tools: ROLE_TOOLS.reporter,
  }),
};

export const HANDOFFS: ReadonlyArray<{ from: RoleId; to: RoleId; when: string }> = [
  { from: "saboteur", to: "hunter", when: "a mutant survived Stryker" },
  { from: "hunter", to: "auditor", when: "Tirion wrote a test" },
  { from: "auditor", to: "reporter", when: "the gates gave a verdict" },
  { from: "auditor", to: "hunter", when: "a gate failed and a try is left" },
];

const ROLE_IDS: readonly RoleId[] = ["saboteur", "hunter", "auditor", "reporter"];

export function roleOfTool(toolName: string): RoleId {
  const role = ROLE_IDS.find((id) => ROLE_TOOLS[id].includes(toolName));
  if (role === undefined) {
    throw new Error(`no role owns the tool: ${toolName}`);
  }
  return role;
}
