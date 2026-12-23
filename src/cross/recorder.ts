/**
 * Loaded into the target's mocha with --require. Wraps isMatch so every call and its answer are written down.
 * No top-level await: mocha may load this file with require().
 */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

type IsMatch = (...args: unknown[]) => unknown;

/** Base name of the running test's file, or null outside a test. */
let current: string | null = null;

export const mochaHooks = {
  beforeEach(this: { currentTest?: { file?: string } }): void {
    const file = this.currentTest?.file;
    current = file === undefined ? null : path.basename(file);
  },
  afterEach(): void {
    current = null;
  },
};

/** The answer with picomatch's protection against risky repeated extglobs switched off, or null. */
function unguardedAnswer(original: IsMatch, input: unknown, pattern: unknown, options: object | null): unknown {
  if (typeof pattern !== "string" || !pattern.includes("(")) {
    return null;
  }
  try {
    return original(input, pattern, { ...options, maxExtglobRecursion: false });
  } catch {
    return null;
  }
}

function toLine(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "function" ? "<function>" : v)) + "\n";
}

function install(target: string, output: string): void {
  const index = path.join(target, "index.js");
  const exported = createRequire(index)(index) as { isMatch: IsMatch };
  const original = exported.isMatch;
  exported.isMatch = function (this: unknown, ...args: unknown[]): unknown {
    // A throw from the original goes on to the caller, and nothing is recorded.
    const answer = original.apply(this, args);
    const [input, pattern, given] = args;
    const options = typeof given === "object" ? given : null;
    const unguarded = unguardedAnswer(original, input, pattern, options);
    appendFileSync(output, toLine({ file: current, input, pattern, options, answer, unguarded }));
    return answer;
  };
}

const { CROSS_TARGET, CROSS_ANSWERS } = process.env;
if (!CROSS_TARGET || !CROSS_ANSWERS) {
  throw new Error("recorder: CROSS_TARGET and CROSS_ANSWERS must be set");
}
install(CROSS_TARGET, CROSS_ANSWERS);
