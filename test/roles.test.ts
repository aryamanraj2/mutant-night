import assert from "node:assert/strict";
import { test } from "node:test";

import { coachAgent } from "../src/agents/coach.ts";
import { HANDOFFS, ROLES, ROLE_TOOLS, roleOfTool } from "../src/workflow/roles.ts";
import type { RoleId } from "../src/workflow/roles.ts";

const IDS: RoleId[] = ["saboteur", "hunter", "auditor", "coach", "reporter"];

test("every role is a card with a name, description and exactly its tools", () => {
  assert.deepEqual(Object.keys(ROLES), IDS);
  for (const id of IDS) {
    const role = ROLES[id];
    assert.deepEqual(Object.keys(role), ["id", "name", "description", "tools"], id);
    assert.equal(role.id, id);
    assert.ok(role.name.length > 0, `${id} name`);
    assert.ok(role.description.length > 0, `${id} description`);
    assert.deepEqual(role.tools, ROLE_TOOLS[id], `${id} tools`);
  }
});

test("the Coach's card comes from its agent, which alone names a model", () => {
  assert.equal(ROLES.coach.name, coachAgent.spec.name);
  assert.equal(ROLES.coach.description, coachAgent.spec.description);
  assert.equal(coachAgent.spec.model, "tirion-coach");
  assert.deepEqual(coachAgent.spec.tools, []);
});

test("only the tools the workflow registers are listed", () => {
  assert.deepEqual(ROLE_TOOLS, { saboteur: [], hunter: ["hunt"], auditor: ["audit"], coach: [], reporter: [] });
});

test("handoffs chain the roles, with the Coach between auditor and hunter", () => {
  assert.deepEqual(
    HANDOFFS.map((h) => [h.from, h.to]),
    [
      ["saboteur", "hunter"],
      ["hunter", "auditor"],
      ["auditor", "reporter"],
      ["auditor", "hunter"],
      ["auditor", "coach"],
      ["coach", "hunter"],
    ],
  );
  for (const h of HANDOFFS) {
    assert.ok(h.when.length > 0);
  }
});

test("roleOfTool maps the registered tools and throws on any other", () => {
  assert.equal(roleOfTool("hunt"), "hunter");
  assert.equal(roleOfTool("audit"), "auditor");
  assert.throws(() => roleOfTool("sabotage"), /no role owns the tool: sabotage/);
  assert.throws(() => roleOfTool("nope"), /no role owns the tool: nope/);
});
