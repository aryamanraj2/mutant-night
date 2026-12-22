import assert from "node:assert/strict";
import { test } from "node:test";

import { childEnv } from "../src/agents/child-env.ts";

const DENIED = ["SONAR_TOKEN", "DISCORD_WEBHOOK_URL", "FI_API_KEY", "FI_SECRET_KEY", "GITHUB_TOKEN", "GH_TOKEN"];

test("childEnv removes each denied name, keeps the others and leaves its input alone", () => {
  const kept = { PATH: "/bin", HOME: "/home/x", ANTHROPIC_API_KEY: "dummy" };
  const input: NodeJS.ProcessEnv = { ...kept, ...Object.fromEntries(DENIED.map((name) => [name, "dummy"])) };
  const before = { ...input };
  assert.deepEqual(childEnv(input), kept);
  assert.deepEqual(input, before);
});

test("childEnv reads process.env by default", () => {
  const previous = process.env.GH_TOKEN;
  process.env.GH_TOKEN = "dummy";
  try {
    const env = childEnv();
    assert.equal("GH_TOKEN" in env, false);
    assert.equal(env.PATH, process.env.PATH);
  } finally {
    if (previous === undefined) {
      delete process.env.GH_TOKEN;
    } else {
      process.env.GH_TOKEN = previous;
    }
  }
});
