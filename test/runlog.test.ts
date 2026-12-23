import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  GENESIS_HASH,
  canonicalJson,
  eventHash,
  openRunLog,
  verifyEvents,
  verifyFile,
} from "../src/log/runlog.ts";

function withTmp(fn: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mn-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function threeEventsText(dir: string): string {
  const log = openRunLog(dir);
  log.append("system", "a", "one", { n: 1 });
  log.append("hunter", "b", "two", { n: 2 });
  log.append("auditor", "c", "three");
  log.close();
  return readFileSync(path.join(dir, "events.jsonl"), "utf8");
}

test("canonicalJson sorts nested keys and keeps array order", () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: [3, 1, 2], c: null } }),
    '{"a":{"c":null,"d":[3,1,2]},"b":1}',
  );
  assert.equal(
    canonicalJson({ x: 1, y: { p: 1, q: 2 } }),
    canonicalJson({ y: { q: 2, p: 1 }, x: 1 }),
  );
  assert.equal(canonicalJson([{ b: 1, a: 2 }]), '[{"a":2,"b":1}]');
  assert.equal(canonicalJson("s"), '"s"');
  assert.equal(canonicalJson({ b: 1, B: 2, a: 3 }), '{"B":2,"a":3,"b":1}');
});

test("GENESIS_HASH is 64 zeros", () => {
  assert.equal(GENESIS_HASH, "0".repeat(64));
});

test("chain links events and headHash follows", () => {
  withTmp((dir) => {
    const log = openRunLog(dir);
    assert.equal(log.headHash(), GENESIS_HASH);
    const first = log.append("system", "t.one", "first", { k: "v" });
    assert.equal(first.prevHash, GENESIS_HASH);
    assert.equal(log.headHash(), first.hash);
    assert.equal(
      first.hash,
      eventHash(GENESIS_HASH, {
        ts: first.ts,
        agent: first.agent,
        type: first.type,
        message: first.message,
        data: first.data,
      }),
    );
    const second = log.append("hunter", "t.two", "second");
    assert.equal(second.prevHash, first.hash);
    assert.deepEqual(second.data, {});
    assert.equal(log.headHash(), second.hash);
    log.close();
  });
});

test("creates the directory recursively", () => {
  withTmp((dir) => {
    const nested = path.join(dir, "a", "b");
    const log = openRunLog(nested);
    log.append("system", "t", "m");
    log.close();
    assert.equal(verifyFile(path.join(nested, "events.jsonl")).ok, true);
  });
});

test("human log line format uses local HH:MM and pads the agent", () => {
  withTmp((dir) => {
    const fixed = new Date(2025, 11, 20, 2, 14, 5);
    const log = openRunLog(dir, { now: () => fixed });
    const ev = log.append("saboteur", "scan", "scan.js: 514 mutants, 136 survived");
    log.append("hunter", "x", "short agent");
    log.close();
    assert.equal(ev.ts, fixed.toISOString());
    const lines = readFileSync(path.join(dir, "night-shift.log"), "utf8").split("\n");
    assert.equal(lines[0], "02:14  saboteur  scan.js: 514 mutants, 136 survived");
    assert.equal(lines[1], "02:14  hunter    short agent");
    assert.equal(lines[2], "");
  });
});

test("reopen continues the chain", () => {
  withTmp((dir) => {
    const a = openRunLog(dir);
    a.append("system", "t", "one");
    const second = a.append("system", "t", "two");
    a.close();
    const b = openRunLog(dir);
    assert.equal(b.headHash(), second.hash);
    const third = b.append("system", "t", "three");
    b.close();
    assert.equal(third.prevHash, second.hash);
    const result = verifyFile(path.join(dir, "events.jsonl"));
    assert.equal(result.ok, true);
    assert.equal(result.count, 3);
  });
});

test("reopening an empty events file starts at genesis", () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, "events.jsonl"), "");
    const log = openRunLog(dir);
    assert.equal(log.headHash(), GENESIS_HASH);
    log.close();
  });
});

test("torn tail is dropped and recorded", () => {
  withTmp((dir) => {
    const a = openRunLog(dir);
    a.append("system", "t", "one");
    a.append("system", "t", "two");
    a.close();
    const file = path.join(dir, "events.jsonl");
    const partial = '{"ts":"2025-12-20T00:00:00.000Z","agent":"hun';
    appendFileSync(file, partial);

    const b = openRunLog(dir);
    b.close();
    const text = readFileSync(file, "utf8");
    assert.ok(!text.includes(partial));
    const lines = text.trimEnd().split("\n");
    assert.equal(lines.length, 3);
    const last = JSON.parse(lines[2]) as {
      agent: string;
      type: string;
      message: string;
      data: { bytes: number };
    };
    const bytes = Buffer.byteLength(partial);
    assert.equal(last.agent, "system");
    assert.equal(last.type, "log.torn_tail_dropped");
    assert.equal(last.message, `dropped ${bytes} bytes of an unfinished log line`);
    assert.deepEqual(last.data, { bytes });
    const result = verifyFile(file);
    assert.equal(result.ok, true);
    assert.equal(result.count, 3);
  });
});

test("torn tail with no complete line truncates to empty", () => {
  withTmp((dir) => {
    const file = path.join(dir, "events.jsonl");
    writeFileSync(file, '{"half":');
    const log = openRunLog(dir);
    log.close();
    const result = verifyFile(file);
    assert.equal(result.ok, true);
    assert.equal(result.count, 1);
    const first = JSON.parse(readFileSync(file, "utf8").trim()) as {
      prevHash: string;
      data: { bytes: number };
    };
    assert.equal(first.prevHash, GENESIS_HASH);
    assert.equal(first.data.bytes, 8);
  });
});

test("verifyEvents accepts empty text", () => {
  assert.deepEqual(verifyEvents(""), { ok: true, count: 0, headHash: GENESIS_HASH });
});

test("verifyEvents detects changed data", () => {
  withTmp((dir) => {
    const lines = threeEventsText(dir).trimEnd().split("\n");
    const ev = JSON.parse(lines[1]) as { data: Record<string, unknown> };
    ev.data.n = 99;
    lines[1] = JSON.stringify(ev);
    assert.deepEqual(verifyEvents(lines.join("\n") + "\n"), {
      ok: false,
      count: 1,
      line: 2,
      reason: "hash mismatch",
    });
  });
});

test("verifyEvents detects a deleted line", () => {
  withTmp((dir) => {
    const lines = threeEventsText(dir).trimEnd().split("\n");
    lines.splice(1, 1);
    assert.deepEqual(verifyEvents(lines.join("\n") + "\n"), {
      ok: false,
      count: 1,
      line: 2,
      reason: "prevHash mismatch",
    });
  });
});

test("verifyEvents detects garbage and non-object lines", () => {
  withTmp((dir) => {
    const lines = threeEventsText(dir).trimEnd().split("\n");
    const garbage = [lines[0], "not json", lines[2]].join("\n");
    assert.deepEqual(verifyEvents(garbage), {
      ok: false,
      count: 1,
      line: 2,
      reason: "invalid JSON",
    });
    assert.deepEqual(verifyEvents("null\n"), {
      ok: false,
      count: 0,
      line: 1,
      reason: "invalid JSON",
    });
  });
});

test("verifyEvents accepts a full log and reports the head", () => {
  withTmp((dir) => {
    const text = threeEventsText(dir);
    const result = verifyEvents(text);
    assert.equal(result.ok, true);
    assert.equal(result.count, 3);
    const lines = text.trimEnd().split("\n");
    assert.equal(
      result.ok && result.headHash,
      (JSON.parse(lines[2]) as { hash: string }).hash,
    );
  });
});

/** Writes a log of these messages, lets `damage` change its files, reopens it and returns both texts. */
function reopened(
  messages: string[],
  damage: (humanFile: string, eventsFile: string) => void,
): { complete: Buffer; after: Buffer; events: string } {
  let out = { complete: Buffer.alloc(0), after: Buffer.alloc(0), events: "" };
  withTmp((dir) => {
    const humanFile = path.join(dir, "night-shift.log");
    const eventsFile = path.join(dir, "events.jsonl");
    const log = openRunLog(dir);
    for (const message of messages) {
      log.append("hunter", "t", message);
    }
    log.close();
    const complete = readFileSync(humanFile);
    damage(humanFile, eventsFile);
    openRunLog(dir).close();
    out = { complete, after: readFileSync(humanFile), events: readFileSync(eventsFile, "utf8") };
  });
  return out;
}

test("reopening restores a lost last readable line and leaves the events alone", () => {
  let eventsBefore = "";
  const { complete, after, events } = reopened(["one", "two"], (humanFile, eventsFile) => {
    eventsBefore = readFileSync(eventsFile, "utf8");
    const text = readFileSync(humanFile, "utf8");
    writeFileSync(humanFile, text.slice(0, text.indexOf("\n") + 1));
  });
  assert.deepEqual(after, complete);
  assert.equal(events, eventsBefore);
});

test("reopening completes a line cut inside a multi-byte character", () => {
  const { complete, after } = reopened(["one", "survived → killed"], (humanFile) => {
    const bytes = readFileSync(humanFile);
    writeFileSync(humanFile, bytes.subarray(0, bytes.indexOf("→") + 1));
  });
  assert.deepEqual(after, complete);
});

test("reopening recreates a missing readable log", () => {
  const { complete, after } = reopened(["one", "two"], (humanFile) => rmSync(humanFile));
  assert.deepEqual(after, complete);
});

test("reopening completes a message with a line break", () => {
  const { complete, after } = reopened(["one", "first half\nsecond half"], (humanFile) => {
    const bytes = readFileSync(humanFile);
    writeFileSync(humanFile, bytes.subarray(0, bytes.indexOf("second")));
  });
  assert.deepEqual(after, complete);
});

test("reopening a complete readable log changes nothing", () => {
  const { complete, after } = reopened(["one", "two"], () => {
    // No damage.
  });
  assert.deepEqual(after, complete);
});

test("reopening leaves an edited readable log alone", () => {
  const edited = "00:00  hunter    edited\n";
  const { after } = reopened(["one", "two"], (humanFile) => writeFileSync(humanFile, edited));
  assert.equal(after.toString("utf8"), edited);
});

test("a torn event tail with a complete readable log only adds the torn-tail line", () => {
  const partial = '{"half":';
  const { complete, after } = reopened(["one", "two"], (_humanFile, eventsFile) => {
    appendFileSync(eventsFile, partial);
  });
  assert.deepEqual(after.subarray(0, complete.length), complete);
  assert.match(
    after.subarray(complete.length).toString("utf8"),
    /^\d\d:\d\d {2}system {4}dropped 8 bytes of an unfinished log line\n$/,
  );
});

test("a damaged earlier event line still opens and leaves the readable log alone", () => {
  const { after } = reopened(["one", "two"], (humanFile, eventsFile) => {
    const lines = readFileSync(eventsFile, "utf8").split("\n");
    lines[0] = "not json";
    writeFileSync(eventsFile, lines.join("\n"));
    writeFileSync(humanFile, "");
  });
  assert.equal(after.length, 0);
});

test("opening refuses a last event line that is not an event", () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, "events.jsonl"), "not json\n");
    assert.throws(() => openRunLog(dir), /last line of events\.jsonl/);
  });
});

test("mkdirSync helper sanity: logs land in the given dir", () => {
  withTmp((dir) => {
    const sub = path.join(dir, "runs");
    mkdirSync(sub);
    const log = openRunLog(sub);
    log.append("chaos", "t", "boom");
    log.close();
    assert.ok(readFileSync(path.join(sub, "night-shift.log"), "utf8").includes("boom"));
  });
});
