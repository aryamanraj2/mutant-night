import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  branchFor,
  changedFiles,
  commitAll,
  diffPatch,
  ensureWorktree,
  git,
  removeWorktree,
} from "../src/git/worktree.ts";

process.env.GIT_AUTHOR_NAME = "Test";
process.env.GIT_AUTHOR_EMAIL = "test@example.invalid";
process.env.GIT_COMMITTER_NAME = "Test";
process.env.GIT_COMMITTER_EMAIL = "test@example.invalid";

const KEY = "ab".repeat(32);

interface Env {
  repoDir: string;
  worktreesDir: string;
  baseRef: string;
}

function sh(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo(root: string): Env {
  const repoDir = path.join(root, "repo");
  fs.mkdirSync(path.join(repoDir, "node_modules", "dep"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "node_modules", "dep", "index.js"), "module.exports = 1;\n");
  fs.writeFileSync(path.join(repoDir, "index.js"), "module.exports = 'a';\n");
  sh(repoDir, ["init", "-q", "-b", "main"]);
  // node_modules stays untracked in the main checkout, as in a real target fork.
  fs.writeFileSync(path.join(repoDir, ".git", "info", "exclude"), "node_modules\n");
  sh(repoDir, ["add", "-A"]);
  sh(repoDir, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"]);
  return { repoDir, worktreesDir: path.join(root, "worktrees"), baseRef: sh(repoDir, ["rev-parse", "HEAD"]) };
}

async function withRepo(fn: (env: Env) => Promise<void>): Promise<void> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mn-wt-")));
  try {
    await fn(makeRepo(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function open(env: Env, fresh = false) {
  return ensureWorktree(env.repoDir, env.worktreesDir, KEY, env.baseRef, fresh);
}

test("branchFor uses the first 12 hex chars and rejects bad keys", () => {
  assert.equal(branchFor(KEY), "mutant/abababababab");
  assert.throws(() => branchFor("abc"), /64 lowercase hex/);
  assert.throws(() => branchFor("AB".repeat(32)), /64 lowercase hex/);
  assert.throws(() => branchFor("zz".repeat(32)), /64 lowercase hex/);
});

test("git rejects with args and stderr for a bad command", async () => {
  await assert.rejects(
    () => git(os.tmpdir(), ["definitely-not-a-command"]),
    (err: Error) => err.message.includes("definitely-not-a-command") && /not a git command/.test(err.message),
  );
});

test("new worktree is on the branch, at baseRef, with node_modules symlinked", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    assert.equal(wt.branch, branchFor(KEY));
    assert.equal(wt.dir, path.join(env.worktreesDir, KEY.slice(0, 12)));
    assert.ok(fs.existsSync(path.join(wt.dir, "index.js")));
    assert.equal(sh(wt.dir, ["branch", "--show-current"]), wt.branch);
    assert.equal(sh(wt.dir, ["rev-parse", "HEAD"]), env.baseRef);
    const link = path.join(wt.dir, "node_modules");
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.ok(fs.existsSync(path.join(link, "dep", "index.js")));
  }));

test("reusing keeps work unless fresh is true", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    const scratch = path.join(wt.dir, "scratch.txt");
    fs.writeFileSync(scratch, "work\n");
    fs.writeFileSync(path.join(wt.dir, "index.js"), "changed\n");

    await open(env, false);
    assert.ok(fs.existsSync(scratch));

    const again = await open(env, true);
    assert.equal(again.dir, wt.dir);
    assert.ok(!fs.existsSync(scratch));
    assert.equal(fs.readFileSync(path.join(wt.dir, "index.js"), "utf8"), "module.exports = 'a';\n");
    assert.equal(sh(wt.dir, ["rev-parse", "HEAD"]), env.baseRef);
    assert.ok(fs.lstatSync(path.join(wt.dir, "node_modules")).isSymbolicLink());
  }));

test("fresh reset also drops commits made on the branch", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    fs.writeFileSync(path.join(wt.dir, "extra.js"), "x\n");
    const sha = await commitAll(wt, "work");
    assert.notEqual(sha, env.baseRef);
    await open(env, true);
    assert.equal(sh(wt.dir, ["rev-parse", "HEAD"]), env.baseRef);
  }));

test("a half-created plain dir is replaced by a working worktree", () =>
  withRepo(async (env) => {
    const dir = path.join(env.worktreesDir, KEY.slice(0, 12));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "junk.txt"), "junk\n");
    const wt = await open(env);
    assert.ok(!fs.existsSync(path.join(wt.dir, "junk.txt")));
    assert.equal(sh(wt.dir, ["branch", "--show-current"]), wt.branch);
    assert.ok(fs.existsSync(path.join(wt.dir, "index.js")));
  }));

test("a registered worktree whose dir was deleted is recreated", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    fs.rmSync(wt.dir, { recursive: true, force: true });
    const again = await open(env);
    assert.ok(fs.existsSync(path.join(again.dir, "index.js")));
    assert.equal(sh(again.dir, ["branch", "--show-current"]), again.branch);
  }));

test("a registered worktree on another branch is replaced", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    sh(wt.dir, ["checkout", "-q", "-b", "other"]);
    const again = await open(env);
    assert.equal(sh(again.dir, ["branch", "--show-current"]), again.branch);
  }));

test("changedFiles and diffPatch list new and modified files, never node_modules", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    fs.mkdirSync(path.join(wt.dir, "test"));
    fs.writeFileSync(path.join(wt.dir, "test", "new.test.js"), "// new\n");
    fs.writeFileSync(path.join(wt.dir, "index.js"), "module.exports = 'b';\n");
    fs.writeFileSync(path.join(wt.dir, "node_modules", "dep", "extra.js"), "x\n");

    assert.deepEqual(await changedFiles(wt), ["index.js", "test/new.test.js"]);
    const patch = await diffPatch(wt);
    assert.match(patch, /diff --git a\/index\.js b\/index\.js/);
    assert.match(patch, /test\/new\.test\.js/);
    assert.ok(!patch.includes("node_modules"));
    assert.ok(patch.endsWith("\n"));
  }));

test("changedFiles and diffPatch are empty on a clean tree", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    assert.deepEqual(await changedFiles(wt), []);
    assert.equal(await diffPatch(wt), "");
  }));

test("commitAll returns a new sha, then the same sha when nothing changed", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    fs.writeFileSync(path.join(wt.dir, "added.js"), "1\n");
    const first = await commitAll(wt, "add file");
    assert.notEqual(first, env.baseRef);
    assert.equal(sh(wt.dir, ["rev-parse", "HEAD"]), first);
    assert.equal(await commitAll(wt, "nothing"), first);
    assert.deepEqual(await changedFiles(wt), ["added.js"]);
  }));

/** Leave the lock a killed git command would leave in the git directory of `cwd`. */
function leaveIndexLock(cwd: string): string {
  const lock = path.resolve(cwd, sh(cwd, ["rev-parse", "--git-path", "index.lock"]));
  fs.writeFileSync(lock, "");
  return lock;
}

test("a leftover index.lock does not stop a fresh reuse, and the main repository's lock stays", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    const lock = leaveIndexLock(wt.dir);
    const mainLock = leaveIndexLock(env.repoDir);
    fs.writeFileSync(path.join(wt.dir, "index.js"), "changed\n");

    await open(env, true);
    assert.ok(!fs.existsSync(lock));
    assert.ok(fs.existsSync(mainLock));
    assert.equal(fs.readFileSync(path.join(wt.dir, "index.js"), "utf8"), "module.exports = 'a';\n");
  }));

test("a leftover index.lock does not stop a later add and commit after a plain reuse", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    fs.writeFileSync(path.join(wt.dir, "added.js"), "1\n");
    leaveIndexLock(wt.dir);
    const mainLock = leaveIndexLock(env.repoDir);
    await assert.rejects(() => changedFiles(wt), /index\.lock/);

    await open(env, false);
    assert.deepEqual(await changedFiles(wt), ["added.js"]);
    assert.notEqual(await commitAll(wt, "add file"), env.baseRef);
    assert.ok(fs.existsSync(mainLock));
  }));

test("removeWorktree removes dir and branch, and is safe to repeat", () =>
  withRepo(async (env) => {
    const wt = await open(env);
    await removeWorktree(wt);
    assert.ok(!fs.existsSync(wt.dir));
    assert.equal(sh(env.repoDir, ["branch", "--list", wt.branch]), "");
    assert.ok(fs.existsSync(path.join(env.repoDir, "node_modules", "dep", "index.js")));
    await removeWorktree(wt);
    const again = await open(env);
    assert.ok(fs.existsSync(path.join(again.dir, "index.js")));
  }));
