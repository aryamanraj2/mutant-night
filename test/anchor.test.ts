import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { anchorBranch, anchorOnce, sanitizeAnchorError, startAnchoring } from "../src/log/anchor.ts";
import type { AnchorOptions, AnchorResult } from "../src/log/anchor.ts";
import { openRunLog, verifyFile } from "../src/log/runlog.ts";

const BRANCH = "runs/2026-12-21-night1";

interface Rig {
  dir: string;
  bare: string; // the remote
  work: string; // the checkout with one commit on main
  runs: string; // the run log's directory
  env: NodeJS.ProcessEnv;
  opts: AnchorOptions;
}

function testEnv(home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
}

function sh(cwd: string, env: NodeJS.ProcessEnv, args: string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

function makeRig(): Rig {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-anchor-test-"));
  const env = testEnv(dir);
  const bare = path.join(dir, "remote.git");
  const work = path.join(dir, "work");
  const runs = path.join(dir, "night1");
  fs.mkdirSync(runs);
  fs.mkdirSync(work);
  sh(dir, env, ["init", "--bare", "-b", "main", bare]);
  sh(work, env, ["init", "-b", "main"]);
  fs.writeFileSync(path.join(work, "README.md"), "hello\n");
  sh(work, env, ["add", "README.md"]);
  sh(work, env, ["-c", "commit.gpgsign=false", "commit", "-m", "first"]);
  sh(work, env, ["remote", "add", "origin", bare]);
  const opts: AnchorOptions = {
    repoDir: work,
    remote: "origin",
    branch: BRANCH,
    eventsFile: path.join(runs, "events.jsonl"),
    env,
  };
  return { dir, bare, work, runs, env, opts };
}

function dropRig(rig: Rig): void {
  fs.rmSync(rig.dir, { recursive: true, force: true });
}

async function withRig(fn: (rig: Rig) => Promise<void>): Promise<void> {
  const rig = makeRig();
  try {
    await fn(rig);
  } finally {
    dropRig(rig);
  }
}

function appendEvents(rig: Rig, count: number): void {
  const log = openRunLog(rig.runs);
  try {
    for (let i = 0; i < count; i++) {
      log.append("test", "test.event", `event ${i}`, { i });
    }
  } finally {
    log.close();
  }
}

function verified(rig: Rig): { count: number; headHash: string } {
  const result = verifyFile(rig.opts.eventsFile);
  assert.ok(result.ok);
  return { count: result.count, headHash: result.headHash };
}

function remoteHead(rig: Rig): { anchoredAt: string; count: number; headHash: string; runsDir: string } {
  return JSON.parse(sh(rig.bare, rig.env, ["show", `${BRANCH}:head.json`]));
}

function remoteCommits(rig: Rig): number {
  return Number(sh(rig.bare, rig.env, ["rev-list", "--count", BRANCH]));
}

function localTip(rig: Rig): string {
  return sh(rig.work, rig.env, ["rev-parse", `refs/heads/${BRANCH}`]);
}

function hasLocalBranch(rig: Rig): boolean {
  return sh(rig.work, rig.env, ["for-each-ref", `refs/heads/${BRANCH}`]).length > 0;
}

function okResult(result: AnchorResult): Extract<AnchorResult, { ok: true }> {
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result;
}

test("the first anchor creates the remote branch with the verified count and head hash", () =>
  withRig(async (rig) => {
    appendEvents(rig, 3);
    const result = okResult(await anchorOnce(rig.opts));
    const expected = verified(rig);
    assert.equal(result.pushed, true);
    assert.equal(result.count, expected.count);
    assert.equal(result.headHash, expected.headHash);
    assert.equal(result.commit, localTip(rig));

    const head = remoteHead(rig);
    assert.equal(head.count, expected.count);
    assert.equal(head.headHash, expected.headHash);
    assert.equal(head.runsDir, "night1");
    assert.match(head.anchoredAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    const raw = sh(rig.bare, rig.env, ["cat-file", "-p", `${BRANCH}:head.json`]);
    assert.equal(raw, JSON.stringify(head), "head.json is one canonical line");
    assert.equal(
      sh(rig.bare, rig.env, ["log", "-1", "--format=%s", BRANCH]),
      `anchor: ${expected.count} events, head ${expected.headHash.slice(0, 12)}`,
    );
    assert.equal(remoteCommits(rig), 1);
  }));

test("more events give a second commit on top of the first, pushed as a fast-forward", () =>
  withRig(async (rig) => {
    appendEvents(rig, 2);
    const first = okResult(await anchorOnce(rig.opts));
    appendEvents(rig, 2);
    const second = okResult(await anchorOnce(rig.opts));

    assert.equal(second.pushed, true);
    assert.notEqual(second.commit, first.commit);
    assert.equal(second.count, first.count + 2);
    assert.equal(sh(rig.work, rig.env, ["rev-parse", `${second.commit}^`]), first.commit);
    assert.equal(remoteCommits(rig), 2);
    assert.equal(sh(rig.bare, rig.env, ["rev-parse", BRANCH]), second.commit);
    assert.equal(remoteHead(rig).headHash, verified(rig).headHash);
  }));

test("with no new events there is no new commit and nothing to push", () =>
  withRig(async (rig) => {
    appendEvents(rig, 2);
    const first = okResult(await anchorOnce(rig.opts));
    const again = okResult(await anchorOnce(rig.opts));
    assert.equal(again.commit, undefined);
    assert.equal(again.pushed, false);
    assert.equal(again.count, first.count);
    assert.equal(again.headHash, first.headHash);
    assert.equal(localTip(rig), first.commit);
    assert.equal(remoteCommits(rig), 1);
  }));

test("a last line without its newline is ignored", () =>
  withRig(async (rig) => {
    appendEvents(rig, 2);
    const expected = verified(rig);
    fs.appendFileSync(rig.opts.eventsFile, '{"ts":"half a li');
    const result = okResult(await anchorOnce(rig.opts));
    assert.equal(result.count, expected.count);
    assert.equal(result.headHash, expected.headHash);
    assert.equal(remoteHead(rig).count, expected.count);
  }));

test("a file with no complete line anchors zero events", () =>
  withRig(async (rig) => {
    fs.writeFileSync(rig.opts.eventsFile, '{"ts":"half a li');
    const result = okResult(await anchorOnce(rig.opts));
    assert.equal(result.count, 0);
    assert.equal(remoteHead(rig).count, 0);
  }));

test("a tampered line is refused and creates no commit", () =>
  withRig(async (rig) => {
    appendEvents(rig, 3);
    const text = fs.readFileSync(rig.opts.eventsFile, "utf8");
    fs.writeFileSync(rig.opts.eventsFile, text.replace("event 1", "event X"));
    const result = await anchorOnce(rig.opts);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, /verification at line 2: hash mismatch/);
    assert.equal(hasLocalBranch(rig), false);
    assert.equal(sh(rig.bare, rig.env, ["for-each-ref", "refs/heads"]), "");
  }));

test("a tampered line after an anchor leaves the anchored branch where it was", () =>
  withRig(async (rig) => {
    appendEvents(rig, 2);
    const first = okResult(await anchorOnce(rig.opts));
    const text = fs.readFileSync(rig.opts.eventsFile, "utf8");
    fs.writeFileSync(rig.opts.eventsFile, text.replace("event 0", "event Z"));
    assert.equal((await anchorOnce(rig.opts)).ok, false);
    assert.equal(localTip(rig), first.commit);
    assert.equal(remoteCommits(rig), 1);
  }));

test("a missing events file is an error, not a throw", () =>
  withRig(async (rig) => {
    const result = await anchorOnce({ ...rig.opts, eventsFile: path.join(rig.runs, "nope.jsonl") });
    assert.equal(result.ok, false);
  }));

test("an unreachable remote fails but keeps the local anchors; the next call pushes both", () =>
  withRig(async (rig) => {
    fs.rmSync(rig.bare, { recursive: true, force: true });
    appendEvents(rig, 2);
    const first = await anchorOnce(rig.opts);
    assert.equal(first.ok, false);
    assert.ok(hasLocalBranch(rig));
    const firstTip = localTip(rig);

    appendEvents(rig, 2);
    const second = await anchorOnce(rig.opts);
    assert.equal(second.ok, false);
    assert.equal(sh(rig.work, rig.env, ["rev-parse", `${localTip(rig)}^`]), firstTip);

    sh(rig.dir, rig.env, ["init", "--bare", "-b", "main", rig.bare]);
    const recovered = okResult(await anchorOnce(rig.opts));
    assert.equal(recovered.pushed, true);
    assert.equal(recovered.commit, undefined);
    assert.equal(remoteCommits(rig), 2);
    assert.equal(sh(rig.bare, rig.env, ["rev-parse", BRANCH]), localTip(rig));
    assert.equal(remoteHead(rig).count, verified(rig).count);

    const quiet = okResult(await anchorOnce(rig.opts));
    assert.equal(quiet.pushed, false);
  }));

test("anchoring leaves HEAD, the index and the working tree of the checkout alone", () =>
  withRig(async (rig) => {
    fs.writeFileSync(path.join(rig.work, "staged.txt"), "staged\n");
    sh(rig.work, rig.env, ["add", "staged.txt"]);
    fs.writeFileSync(path.join(rig.work, "untracked.txt"), "untracked\n");
    fs.appendFileSync(path.join(rig.work, "README.md"), "edited\n");
    appendEvents(rig, 2);

    const indexFile = path.join(rig.work, ".git", "index");
    const headBefore = sh(rig.work, rig.env, ["rev-parse", "HEAD"]);
    const statusBefore = sh(rig.work, rig.env, ["status", "--porcelain"]);
    const indexBefore = fs.readFileSync(indexFile);
    const readmeBefore = fs.readFileSync(path.join(rig.work, "README.md"), "utf8");

    okResult(await anchorOnce(rig.opts));
    appendEvents(rig, 1);
    okResult(await anchorOnce(rig.opts));

    assert.equal(sh(rig.work, rig.env, ["rev-parse", "HEAD"]), headBefore);
    assert.equal(sh(rig.work, rig.env, ["symbolic-ref", "--short", "HEAD"]), "main");
    assert.equal(sh(rig.work, rig.env, ["status", "--porcelain"]), statusBefore);
    assert.ok(indexBefore.equals(fs.readFileSync(indexFile)), "the index file changed");
    assert.equal(fs.readFileSync(path.join(rig.work, "README.md"), "utf8"), readmeBefore);
    assert.equal(fs.existsSync(path.join(rig.work, "head.json")), false);
  }));

test("commits use the watchdog identity when the env has none", () =>
  withRig(async (rig) => {
    appendEvents(rig, 1);
    const env: NodeJS.ProcessEnv = { ...rig.env };
    delete env.GIT_AUTHOR_NAME;
    delete env.GIT_AUTHOR_EMAIL;
    delete env.GIT_COMMITTER_NAME;
    delete env.GIT_COMMITTER_EMAIL;
    okResult(await anchorOnce({ ...rig.opts, env }));
    assert.equal(
      sh(rig.bare, rig.env, ["log", "-1", "--format=%an <%ae> / %cn <%ce>", BRANCH]),
      "Mutant Night watchdog <watchdog@mutant-night.invalid> / Mutant Night watchdog <watchdog@mutant-night.invalid>",
    );
  }));

test("git is found through a fixed PATH, not the PATH of the caller's env", () =>
  withRig(async (rig) => {
    const fakeBin = path.join(rig.dir, "fakebin");
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(fakeBin, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    appendEvents(rig, 2);
    const env: NodeJS.ProcessEnv = { ...rig.env, PATH: fakeBin };
    const result = okResult(await anchorOnce({ ...rig.opts, env }));
    assert.equal(result.pushed, true);
    assert.equal(remoteHead(rig).count, verified(rig).count);
  }));

test("a tip without a readable head.json is replaced by a fresh anchor", () =>
  withRig(async (rig) => {
    appendEvents(rig, 1);
    const tree = sh(rig.work, rig.env, ["rev-parse", "HEAD^{tree}"]);
    const odd = sh(rig.work, rig.env, ["commit-tree", tree, "-m", "no head.json here"]);
    sh(rig.work, rig.env, ["update-ref", `refs/heads/${BRANCH}`, odd]);
    const result = okResult(await anchorOnce(rig.opts));
    assert.notEqual(result.commit, undefined);
    assert.equal(sh(rig.work, rig.env, ["rev-parse", `${localTip(rig)}^`]), odd);
  }));

test("startAnchoring anchors on an interval and stop() runs a last anchor with the final event", () =>
  withRig(async (rig) => {
    const results: AnchorResult[] = [];
    const anchoring = startAnchoring(rig.opts, 40, (r) => results.push(r));
    const pushedCommits = (): number => results.filter((r) => r.ok && r.commit !== undefined).length;
    const deadline = Date.now() + 30_000;
    while (pushedCommits() < 2) {
      assert.ok(Date.now() < deadline, "fewer than 2 anchors within 30 s");
      appendEvents(rig, 1);
      await sleep(100);
    }
    appendEvents(rig, 1);
    await anchoring.stop();
    await anchoring.stop();

    const last = okResult(results[results.length - 1]);
    const expected = verified(rig);
    assert.equal(last.count, expected.count);
    assert.equal(last.headHash, expected.headHash);
    assert.equal(remoteHead(rig).count, expected.count);
    assert.ok(remoteCommits(rig) >= 3);

    const seen = results.length;
    await sleep(150);
    assert.equal(results.length, seen, "no anchor runs after stop()");
  }));

test("a throwing result callback does not stop anchoring", () =>
  withRig(async (rig) => {
    appendEvents(rig, 1);
    let calls = 0;
    const anchoring = startAnchoring(rig.opts, 30, () => {
      calls++;
      throw new Error("callback failed");
    });
    const deadline = Date.now() + 30_000;
    while (calls < 2) {
      assert.ok(Date.now() < deadline, "fewer than 2 calls within 30 s");
      await sleep(50);
    }
    await anchoring.stop();
    assert.ok(calls >= 3);
    assert.equal(remoteHead(rig).count, verified(rig).count);
  }));

test("a URL with credentials in an error is shown as https://***@host/x", () =>
  withRig(async (rig) => {
    const result = await anchorOnce({ ...rig.opts, eventsFile: "https://user:tok@host/x" });
    assert.equal(result.ok, false);
    const error = result.ok ? "" : result.error;
    assert.ok(error.includes("https://***@host/x"), error);
    assert.equal(error.includes("tok"), false);
  }));

test("sanitizeAnchorError keeps the last line, hides credentials and cuts to 200 characters", () => {
  assert.equal(
    sanitizeAnchorError("first\nfatal: unable to access 'https://user:p@ss@example.com/x/'\n\n"),
    "fatal: unable to access 'https://***@example.com/x/'",
  );
  assert.equal(sanitizeAnchorError("http://a:b@h/x"), "http://***@h/x");
  assert.equal(sanitizeAnchorError("x".repeat(500)).length, 200);
  assert.equal(sanitizeAnchorError(" \n "), "unknown error");
  assert.equal(sanitizeAnchorError("no credentials at https://example.com/x"), "no credentials at https://example.com/x");
});

test("anchorBranch uses the UTC date and the basename of the runs dir", () => {
  assert.equal(anchorBranch("/data/night1", new Date("2026-12-21T23:30:00Z")), "runs/2026-12-21-night1");
  assert.equal(anchorBranch("/data/night1/", new Date("2026-12-21T01:00:00+05:30")), "runs/2026-12-20-night1");
  assert.equal(anchorBranch("runs", new Date("2026-01-02T00:00:00Z")), "runs/2026-01-02-runs");
});
