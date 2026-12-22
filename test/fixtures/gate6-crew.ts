import { execFileSync } from "node:child_process";
import fs from "node:fs";

import { audit } from "../../src/agents/gate6.ts";
import type { Gate6Deps } from "../../src/agents/gate6.ts";
import { openRunLog } from "../../src/log/runlog.ts";
import { openStore } from "../../src/store/db.ts";

// One crew process for the auto-merge crash test: audit() with autoMerge on and a SonarQube that always passes.
// argv[2] is a JSON file with the paths; FAKE_GH_STATE and FAKE_GH_REMOTE come from the environment.
// SonarQube answers that it analyzed the current commit of the mutant branch.

export interface CrewConfig {
  key: string;
  dbPath: string;
  logDir: string;
  repoDir: string;
  worktreesDir: string;
  testCommand: string[];
  fakeGh: string;
}

async function main(): Promise<void> {
  const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8")) as CrewConfig;
  const head = (): string =>
    execFileSync("git", ["rev-parse", `refs/heads/mutant/${config.key.slice(0, 12)}`], {
      cwd: config.repoDir,
      encoding: "utf8",
    }).trim();
  const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
    const body = String(input).includes("/api/project_pull_requests/list")
      ? { pullRequests: [{ key: "1", commit: { sha: head() } }] }
      : { projectStatus: { status: "OK" } };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const store = openStore(config.dbPath);
  const log = openRunLog(config.logDir);
  const deps: Gate6Deps = {
    store,
    log,
    repoDir: config.repoDir,
    worktreesDir: config.worktreesDir,
    testCommand: config.testCommand,
    githubRepo: "aryamanraj2/picomatch",
    baseBranch: "master",
    gh: [process.execPath, config.fakeGh],
    sonar: { projectKey: "aryamanraj2_picomatch", token: "sq-test-token" },
    poll: { intervalMs: 1, timeoutMs: 10_000 },
    fetch: fakeFetch,
    sleep: () => Promise.resolve(),
    autoMerge: true,
  };
  process.stdout.write(JSON.stringify(await audit(deps, config.key)));
  log.close();
  store.close();
}

await main();
