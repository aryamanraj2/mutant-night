import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { VERSION, versionString } from "../src/version.ts";

test("VERSION matches semver and package.json", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version: string };

  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(VERSION, pkg.version);
});

test("versionString includes version and node version", () => {
  const output = versionString();

  assert.equal(
    output,
    `mutant-night v${VERSION} (node ${process.versions.node})`,
  );
  assert.ok(output.includes(VERSION));
  assert.ok(output.includes(process.versions.node));
});
