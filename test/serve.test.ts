import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { serve } from "../bin/serve.ts";

interface Answer {
  status: number | undefined;
  type: string | undefined;
  body: string;
}

/** Sends the path as it is. fetch() would tidy up the dots first. */
function ask(port: number, url: string, method = "GET"): Promise<Answer> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: url, method }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part: string) => (body += part));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body }));
    }).on("error", reject).end();
  });
}

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-serve-"));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("it gives out the night and the page, on this machine only, and nothing else", () =>
  withDir(async (dir) => {
    const runs = path.join(dir, "runs");
    fs.mkdirSync(runs);
    fs.writeFileSync(path.join(dir, "secret"), "no");
    fs.writeFileSync(path.join(runs, "events.jsonl"), "no");
    fs.writeFileSync(path.join(runs, "night.json"), '{"version":1}');
    const server = await serve(runs, 0);
    try {
      const { port, address } = server.address() as AddressInfo;
      assert.equal(address, "127.0.0.1");
      assert.deepEqual(await ask(port, "/night.json"), { status: 200, type: "application/json", body: '{"version":1}' });
      assert.equal((await ask(port, "/morning-report.html")).status, 404);
      fs.writeFileSync(path.join(runs, "morning-report.html"), "<p>hi</p>");
      assert.equal((await ask(port, "/morning-report.html")).body, "<p>hi</p>");
      for (const url of ["/", "/events.jsonl", "/../secret", "/%2e%2e/secret", "/night.json/../events.jsonl"]) {
        assert.equal((await ask(port, url)).status, 404, url);
      }
      assert.equal((await ask(port, "/night.json", "POST")).status, 404);
    } finally {
      server.close();
    }
  }));

test("bin/serve.ts says where it listens, and says so when the port is taken", { timeout: 20_000 }, () =>
  withDir(async (dir) => {
    const taken = await serve(dir, 0);
    const { port } = taken.address() as AddressInfo;
    const bin = path.resolve(import.meta.dirname, "../bin/serve.ts");
    const run = (value: string) => spawn(process.execPath, [bin], { env: { ...process.env, NIGHT_RUNS_DIR: dir, NIGHT_PORT: value }, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const good = run("0");
      assert.match(String((await once(good.stdout, "data"))[0]), /on this Mac only/);
      good.kill();
      const bad = run(String(port));
      const [code] = await once(bad, "exit");
      assert.equal(code, 1);
    } finally {
      taken.close();
    }
  }));
