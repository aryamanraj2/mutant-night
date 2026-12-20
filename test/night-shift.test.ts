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

const USAGE = "usage: night-shift [--seed-fake <n>] [--real] [--max-units <n>]";

async function captureErrors(fn: () => Promise<void>): Promise<string[]> {
  const original = console.error;
  const printed: string[] = [];
  console.error = (...args: unknown[]) => {
    printed.push(args.join(" "));
  };
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return printed;
}

test("bad arguments return 2 and print the usage", () =>
  withDir(async (dir) => {
    const env = { NIGHT_RUNS_DIR: dir };
    const bad = [
      ["--seed-fake"],
      ["--seed-fake", "x"],
      ["--seed-fake", "0"],
      ["--bogus", "2"],
      ["--seed-fake", "2", "extra"],
      ["--seed-fake", "2", "--real"],
      ["--max-units", "0"],
      ["--max-units", "1.5"],
      ["--max-units"],
    ];
    const printed = await captureErrors(async () => {
      for (const argv of bad) {
        assert.equal(await main(argv, env), 2, argv.join(" "));
      }
    });
    assert.equal(printed.length, bad.length);
    assert.ok(printed.every((line) => line === USAGE));
  }));

test("--real with missing env vars returns 2 and names them", () =>
  withDir(async (dir) => {
    const printed = await captureErrors(async () => {
      assert.equal(await main(["--real"], { NIGHT_RUNS_DIR: dir }), 2);
    });
    const text = printed.join("\n");
    for (const name of ["TARGET_DIR", "TARGET_REPO", "TARGET_FILE", "TARGET_TEST_COMMAND"]) {
      assert.ok(text.includes(name), name);
    }
  }));

test("--max-units limits the fake crew", () =>
  withDir(async (dir) => {
    const env = { NIGHT_RUNS_DIR: dir };
    assert.equal(await main(["--seed-fake", "3", "--max-units", "1"], env), 0);
    const store = openStore(path.join(dir, "state.db"));
    try {
      assert.equal(store.countByStatus().accepted, 1);
    } finally {
      store.close();
    }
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
