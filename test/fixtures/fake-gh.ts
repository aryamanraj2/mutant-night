import { execFileSync } from "node:child_process";
import fs from "node:fs";

// Stand-in for `gh`. State lives in the JSON file named by FAKE_GH_STATE ({ prs: [...], merges?: [...] }).
// "<state>.args" gets one JSON argv line per call. FAKE_GH_MODE=upstream makes `pr create` print an upstream
// URL; FAKE_GH_MODE=fail exits 1 with a message on stderr; FAKE_GH_MODE=view-fail fails only `pr view`.
// A PR's head commit is its `headRefOid`, else the branch's commit in the bare repo named by FAKE_GH_REMOTE.
// `merges` scripts one `pr merge` call each: "fail" (no merge, exit 1), "merge-then-fail" (merged, exit 1),
// "merge-then-kill" (merged, then SIGKILL the caller). Calls past the script merge normally.

interface Pr {
  number: number;
  url: string;
  head: string;
  state?: string; // default "OPEN"
  base?: string; // default "master"
  headRefOid?: string;
  mergeable?: string; // default "MERGEABLE"
  mergeCommit?: { oid: string } | null;
}

interface State {
  prs: Pr[];
  merges?: string[];
}

const argv = process.argv.slice(2);
const mode = process.env.FAKE_GH_MODE ?? "";
const stateFile = process.env.FAKE_GH_STATE;
const MERGE_OID = "a".repeat(40);

function flag(name: string): string {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? "") : "";
}

function readState(): State {
  if (stateFile === undefined || !fs.existsSync(stateFile)) {
    return { prs: [] };
  }
  return JSON.parse(fs.readFileSync(stateFile, "utf8")) as State;
}

function writeState(state: State): void {
  if (stateFile !== undefined) {
    fs.writeFileSync(stateFile, JSON.stringify(state));
  }
}

function fail(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function listPrs(state: State): void {
  const head = flag("--head");
  const wanted = (flag("--state") || "open").toUpperCase();
  const matching = state.prs
    .filter((p) => p.head === head && (wanted === "ALL" || (p.state ?? "OPEN") === wanted))
    .map((p) => ({ number: p.number, url: p.url }));
  process.stdout.write(`${JSON.stringify(matching)}\n`);
}

function createPr(state: State): void {
  const repo = mode === "upstream" ? "micromatch/picomatch" : flag("--repo");
  const number = state.prs.reduce((max, p) => Math.max(max, p.number), 0) + 1;
  const url = `https://github.com/${repo}/pull/${number}`;
  state.prs.push({ number, url, head: flag("--head"), base: flag("--base") });
  writeState(state);
  process.stdout.write(`Creating pull request\n${url}\n`);
}

function findPr(state: State): Pr {
  const pr = state.prs.find((p) => String(p.number) === argv[2]);
  return pr ?? fail(`fake gh: no pull request ${argv[2]}`);
}

function headOid(pr: Pr): string {
  if (pr.headRefOid !== undefined) {
    return pr.headRefOid;
  }
  const remote = process.env.FAKE_GH_REMOTE ?? "";
  return execFileSync("git", ["rev-parse", `refs/heads/${pr.head}`], { cwd: remote, encoding: "utf8" }).trim();
}

function viewPr(state: State): void {
  if (mode === "view-fail") {
    fail("fake gh: view unavailable");
  }
  const pr = findPr(state);
  const view = {
    state: pr.state ?? "OPEN",
    headRefOid: headOid(pr),
    baseRefName: pr.base ?? "master",
    mergeable: pr.mergeable ?? "MERGEABLE",
    mergeCommit: pr.mergeCommit ?? null,
  };
  process.stdout.write(`${JSON.stringify(view)}\n`);
}

function mergePr(state: State): void {
  const pr = findPr(state);
  const step = state.merges?.shift() ?? "";
  if (step === "fail") {
    writeState(state);
    fail("GraphQL: Base branch was modified. Review and try the merge again.\nsecond line");
  }
  if (headOid(pr) !== flag("--match-head-commit")) {
    fail("fake gh: head commit does not match");
  }
  pr.headRefOid = headOid(pr);
  pr.state = "MERGED";
  pr.mergeCommit = { oid: MERGE_OID };
  writeState(state);
  if (step === "merge-then-fail") {
    fail("fake gh: connection reset");
  }
  if (step === "merge-then-kill") {
    process.kill(process.ppid, "SIGKILL");
  }
}

if (stateFile !== undefined) {
  fs.appendFileSync(`${stateFile}.args`, `${JSON.stringify(argv)}\n`);
}
writeState(readState());

if (mode === "fail") {
  fail("fake gh: simulated failure");
}

const COMMANDS: Record<string, (state: State) => void> = {
  "pr list": listPrs,
  "pr create": createPr,
  "pr view": viewPr,
  "pr merge": mergePr,
};
const command = COMMANDS[`${argv[0]} ${argv[1]}`];
if (command === undefined) {
  fail(`fake gh: unsupported command: ${argv.join(" ")}`, 2);
}
command(readState());
