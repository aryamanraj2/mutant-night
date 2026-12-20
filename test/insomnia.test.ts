import assert from "node:assert/strict";
import { test } from "node:test";

import { chaosConfigFromEnv, nextDelayMs, rng } from "../src/chaos/insomnia.ts";

function errorsFor(env: NodeJS.ProcessEnv): string[] {
  const result = chaosConfigFromEnv(env);
  assert.ok("errors" in result, "expected errors");
  return result.errors;
}

function configFor(env: NodeJS.ProcessEnv) {
  const result = chaosConfigFromEnv(env);
  assert.ok("config" in result, "expected a config");
  return result.config;
}

test("defaults are 5 to 25 minutes with a clock seed", () => {
  const before = Date.now();
  const config = configFor({});
  assert.equal(config.minMs, 5 * 60_000);
  assert.equal(config.maxMs, 25 * 60_000);
  assert.ok(config.seed >= before && config.seed <= Date.now());
});

test("minutes may be decimals and the seed is taken from CHAOS_SEED", () => {
  const config = configFor({
    CHAOS_MIN_MINUTES: "0.05",
    CHAOS_MAX_MINUTES: "0.5",
    CHAOS_SEED: "42",
  });
  assert.deepEqual(config, { minMs: 3000, maxMs: 30_000, seed: 42 });
});

test("a tiny minimum never rounds down to zero", () => {
  const config = configFor({ CHAOS_MIN_MINUTES: "1e-9", CHAOS_MAX_MINUTES: "1e-9" });
  assert.deepEqual([config.minMs, config.maxMs], [1, 1]);
});

test("each bad value names its variable", () => {
  const bad = ["abc", "0", "-1", "", "Infinity"];
  for (const value of bad) {
    const minErrors = errorsFor({ CHAOS_MIN_MINUTES: value });
    assert.equal(minErrors.length, 1);
    assert.match(minErrors[0], /^CHAOS_MIN_MINUTES /);
    const maxErrors = errorsFor({ CHAOS_MAX_MINUTES: value });
    assert.equal(maxErrors.length, 1);
    assert.match(maxErrors[0], /^CHAOS_MAX_MINUTES /);
  }
  for (const value of ["abc", "1.5", "", "1e99"]) {
    const seedErrors = errorsFor({ CHAOS_SEED: value });
    assert.equal(seedErrors.length, 1);
    assert.match(seedErrors[0], /^CHAOS_SEED /);
  }
});

test("all bad values are reported together", () => {
  const errors = errorsFor({
    CHAOS_MIN_MINUTES: "x",
    CHAOS_MAX_MINUTES: "y",
    CHAOS_SEED: "z",
  });
  assert.equal(errors.length, 3);
});

test("min above max is an error naming both variables", () => {
  const errors = errorsFor({ CHAOS_MIN_MINUTES: "30" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /CHAOS_MIN_MINUTES/);
  assert.match(errors[0], /CHAOS_MAX_MINUTES/);
});

test("the same seed gives the same sequence, another seed does not", () => {
  const config = { minMs: 300, maxMs: 800, seed: 7 };
  const a = rng(config.seed);
  const b = rng(config.seed);
  const first = Array.from({ length: 20 }, () => nextDelayMs(a, config));
  const second = Array.from({ length: 20 }, () => nextDelayMs(b, config));
  assert.deepEqual(first, second);
  const other = rng(8);
  const third = Array.from({ length: 20 }, () => nextDelayMs(other, config));
  assert.notDeepEqual(first, third);
});

test("rng returns numbers in [0, 1)", () => {
  const random = rng(123);
  for (let i = 0; i < 1000; i++) {
    const n = random();
    assert.ok(n >= 0 && n < 1);
  }
});

test("every delay is a whole number within [minMs, maxMs]", () => {
  const config = { minMs: 300, maxMs: 800, seed: 99 };
  const random = rng(config.seed);
  const seen = new Set<number>();
  for (let i = 0; i < 1000; i++) {
    const delay = nextDelayMs(random, config);
    assert.ok(Number.isInteger(delay));
    assert.ok(delay >= config.minMs && delay <= config.maxMs, `delay ${delay} out of range`);
    seen.add(delay);
  }
  assert.ok(seen.size > 100, "delays should be spread across the range");
});

test("the extremes of the range are reachable", () => {
  const config = { minMs: 10, maxMs: 20, seed: 0 };
  assert.equal(
    nextDelayMs(() => 0, config),
    10,
  );
  assert.equal(
    nextDelayMs(() => 0.999999999, config),
    20,
  );
});

test("min == max always gives that value", () => {
  const config = { minMs: 500, maxMs: 500, seed: 1 };
  const random = rng(config.seed);
  for (let i = 0; i < 50; i++) {
    assert.equal(nextDelayMs(random, config), 500);
  }
});
