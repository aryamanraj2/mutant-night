import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { acquireLock } from "../src/store/lock.ts";

const LOCK_URL = new URL("../src/store/lock.ts", import.meta.url).href;

// Takes the lock, says so on stdout and holds it until it is killed.
const HOLDER = `const { acquireLock } = await import(${JSON.stringify(LOCK_URL)});
const lock = acquireLock(process.argv[1], 0);
if (lock !== undefined) process.stdout.write("locked");
setInterval(() => lock, 1000);
`;

async function withDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-lock-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a held lock is refused after the wait, and is free after release", () =>
  withDir((dir) => {
    const file = path.join(dir, "a.lock");
    const first = acquireLock(file, 0);
    assert.ok(first);
    const began = Date.now();
    assert.equal(acquireLock(file, 300), undefined);
    assert.ok(Date.now() - began >= 250, "did not wait");
    first.release();
    const second = acquireLock(file, 0);
    assert.ok(second);
    second.release();
  }));

test("release is safe to call twice and does not free a later holder", () =>
  withDir((dir) => {
    const file = path.join(dir, "a.lock");
    const first = acquireLock(file, 0);
    assert.ok(first);
    first.release();
    const second = acquireLock(file, 0);
    assert.ok(second);
    first.release();
    assert.equal(acquireLock(file, 0), undefined);
    second.release();
  }));

test("the lock is free after the holding process is SIGKILLed", { timeout: 60_000 }, () =>
  withDir(async (dir) => {
    const file = path.join(dir, "a.lock");
    const child = spawn(process.execPath, ["--input-type=module", "-e", HOLDER, file], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let said = "";
    child.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString("utf8");
    });
    try {
      const deadline = Date.now() + 30_000;
      while (said !== "locked") {
        assert.ok(Date.now() < deadline, "the child never took the lock");
        await sleep(20);
      }
      assert.equal(acquireLock(file, 0), undefined);
      child.kill("SIGKILL");
      const lock = acquireLock(file, 5000);
      assert.ok(lock);
      lock.release();
    } finally {
      child.kill("SIGKILL");
    }
  }));

test("an error that is not a held lock is thrown", () =>
  withDir((dir) => {
    const garbage = path.join(dir, "garbage.lock");
    fs.writeFileSync(garbage, "not a database ".repeat(500));
    assert.throws(() => acquireLock(garbage, 0), /not a database/);
    assert.throws(() => acquireLock(path.join(dir, "missing", "a.lock"), 0), /unable to open/);
  }));
