import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { main } from "../bin/night-shift.ts";
import type { LogEvent } from "../src/log/runlog.ts";
import { openStore } from "../src/store/db.ts";

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("bad --seed-fake arguments return 2", () =>
  withDir(async (dir) => {
    const env = { NIGHT_RUNS_DIR: dir };
    const original = console.error;
    const printed: string[] = [];
    console.error = (...args: unknown[]) => {
      printed.push(args.join(" "));
    };
    try {
      assert.equal(await main(["--seed-fake"], env), 2);
      assert.equal(await main(["--seed-fake", "x"], env), 2);
      assert.equal(await main(["--seed-fake", "0"], env), 2);
      assert.equal(await main(["--bogus", "2"], env), 2);
      assert.equal(await main(["--seed-fake", "2", "extra"], env), 2);
    } finally {
      console.error = original;
    }
    assert.equal(printed.length, 5);
    assert.equal(printed[0], "usage: night-shift [--seed-fake <n>]");
  }));

test("main seeds, runs the crew and logs crew.done", () =>
  withDir(async (dir) => {
    const env = { NIGHT_RUNS_DIR: dir, FAKE_STEP_MS: "0" };
    assert.equal(await main(["--seed-fake", "2"], env), 0);
    const store = openStore(path.join(dir, "state.db"));
    try {
      assert.equal(store.countByStatus().accepted, 2);
    } finally {
      store.close();
    }
    const lines = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").trimEnd().split("\n");
    const last = JSON.parse(lines[lines.length - 1]) as LogEvent;
    assert.equal(last.type, "crew.done");
    assert.equal(last.message, "queue empty: 2 finished in this run");
  }));

test("main with nothing queued finishes zero units", () =>
  withDir(async (dir) => {
    assert.equal(await main([], { NIGHT_RUNS_DIR: dir }), 0);
    const lines = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").trimEnd().split("\n");
    assert.equal((JSON.parse(lines[lines.length - 1]) as LogEvent).message, "queue empty: 0 finished in this run");
  }));
