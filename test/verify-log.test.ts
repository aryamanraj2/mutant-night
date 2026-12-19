import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { main } from "../bin/verify-log.ts";
import { openRunLog } from "../src/log/runlog.ts";

function withTmp(fn: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeLog(dir: string): { file: string; head: string } {
  const log = openRunLog(dir);
  log.append("system", "t", "one");
  log.append("hunter", "t", "two");
  const head = log.headHash();
  log.close();
  return { file: path.join(dir, "events.jsonl"), head };
}

function tamper(file: string): void {
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  const ev = JSON.parse(lines[1]) as { message: string };
  ev.message = "edited";
  lines[1] = JSON.stringify(ev);
  writeFileSync(file, lines.join("\n") + "\n");
}

test("main reports OK for a good log", () => {
  withTmp((dir) => {
    const { file, head } = makeLog(dir);
    const out: string[] = [];
    assert.equal(main([file], (l) => out.push(l)), 0);
    assert.deepEqual(out, [`OK 2 events, head ${head}`]);
  });
});

test("main reports BROKEN for a tampered log", () => {
  withTmp((dir) => {
    const { file } = makeLog(dir);
    tamper(file);
    const out: string[] = [];
    assert.equal(main([file], (l) => out.push(l)), 1);
    assert.deepEqual(out, [
      "BROKEN at line 2: hash mismatch (1 events verified before it)",
    ]);
  });
});

test("main reports a missing file", () => {
  const out: string[] = [];
  assert.equal(main(["/nonexistent/events.jsonl"], (l) => out.push(l)), 2);
  assert.deepEqual(out, ["no log at /nonexistent/events.jsonl"]);
});

test("main defaults to runs/events.jsonl", () => {
  withTmp((dir) => {
    const previous = process.cwd();
    process.chdir(dir);
    try {
      const out: string[] = [];
      assert.equal(main([], (l) => out.push(l)), 2);
      assert.deepEqual(out, ["no log at runs/events.jsonl"]);
    } finally {
      process.chdir(previous);
    }
  });
});

test("script prints OK for a good log", () => {
  withTmp((dir) => {
    const { file } = makeLog(dir);
    const output = execFileSync(process.execPath, ["bin/verify-log.ts", file], {
      encoding: "utf8",
    });
    assert.match(output, /^OK 2 events, head [0-9a-f]{64}\n$/);
  });
});

test("script exits 1 for a tampered log", () => {
  withTmp((dir) => {
    const { file } = makeLog(dir);
    tamper(file);
    let status: number | null = null;
    try {
      execFileSync(process.execPath, ["bin/verify-log.ts", file], {
        encoding: "utf8",
        stdio: "pipe",
      });
    } catch (err) {
      status = (err as { status: number }).status;
    }
    assert.equal(status, 1);
  });
});
