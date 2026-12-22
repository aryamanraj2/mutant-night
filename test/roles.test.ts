import assert from "node:assert/strict";
import { test } from "node:test";

import { HANDOFFS, ROLES, ROLE_TOOLS, roleOfTool } from "../src/workflow/roles.ts";
import type { RoleId } from "../src/workflow/roles.ts";

const IDS: RoleId[] = ["saboteur", "hunter", "auditor", "reporter"];

test("every role has a name, description, instructions and exactly its tools", () => {
  for (const id of IDS) {
    const spec = ROLES[id].spec;
    assert.equal(spec.id, id);
    assert.ok(spec.name.length > 0, `${id} name`);
    assert.ok((spec.description ?? "").length > 0, `${id} description`);
    assert.ok(spec.instructions.length > 0, `${id} instructions`);
    assert.deepEqual(spec.tools, [...ROLE_TOOLS[id]], `${id} tools`);
  }
});

test("no role names a model of its own", () => {
  for (const id of IDS) {
    assert.equal(ROLES[id].spec.model, "echo", `${id} keeps the default placeholder model`);
  }
});

test("the crew's tool names are the four agreed ones", () => {
  assert.deepEqual(ROLE_TOOLS, {
    saboteur: ["sabotage"],
    hunter: ["hunt"],
    auditor: ["audit"],
    reporter: ["report"],
  });
});

test("handoffs chain saboteur to hunter to auditor to reporter", () => {
  assert.deepEqual(
    HANDOFFS.map((h) => [h.from, h.to]),
    [
      ["saboteur", "hunter"],
      ["hunter", "auditor"],
      ["auditor", "reporter"],
      ["auditor", "hunter"],
    ],
  );
  for (const h of HANDOFFS) {
    assert.ok(h.when.length > 0);
  }
});

test("roleOfTool maps all four tools and throws on an unknown one", () => {
  assert.equal(roleOfTool("sabotage"), "saboteur");
  assert.equal(roleOfTool("hunt"), "hunter");
  assert.equal(roleOfTool("audit"), "auditor");
  assert.equal(roleOfTool("report"), "reporter");
  assert.throws(() => roleOfTool("nope"), /no role owns the tool: nope/);
});
