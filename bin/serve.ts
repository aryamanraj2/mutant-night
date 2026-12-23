import { createServer } from "node:http";
import type { Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_PORT = 8787;

/** The only two files it gives out, whatever is asked for. */
const FILES: ReadonlyMap<string, [name: string, type: string]> = new Map([
  ["/night.json", ["night.json", "application/json"]],
  ["/morning-report.html", ["morning-report.html", "text/html; charset=utf-8"]],
]);

/** Hands the finished night to the phone simulator. It listens on this Mac only. */
export async function serve(runsDir: string, port: number): Promise<Server> {
  const server = createServer((request, response) => {
    const file = request.method === "GET" ? FILES.get(request.url ?? "") : undefined;
    const body = file === undefined ? Promise.resolve(undefined) : readFile(path.join(runsDir, file[0])).catch(() => undefined);
    void body.then((bytes) => {
      if (file === undefined || bytes === undefined) {
        response.writeHead(404, { "content-type": "text/plain" }).end("No report here yet.\n");
        return;
      }
      response.writeHead(200, { "content-type": file[1], "cache-control": "no-store" }).end(bytes);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(port, "127.0.0.1", resolve);
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.NIGHT_PORT ?? DEFAULT_PORT);
  const runsDir = process.env.NIGHT_RUNS_DIR ?? "runs";
  try {
    await serve(runsDir, port);
    console.log(`Serving the night in ${runsDir} on this Mac only, port ${port}. Ctrl-C stops it.`);
  } catch (err) {
    console.error(`Could not listen on port ${port}: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
