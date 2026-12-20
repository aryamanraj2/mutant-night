import fs from "node:fs";

// Stand-in for `gh`. State lives in the JSON file named by FAKE_GH_STATE ({ prs: [{ number, url, head }] }).
// "<state>.args" gets one JSON argv line per call. FAKE_GH_MODE=upstream makes `pr create` print an upstream
// URL; FAKE_GH_MODE=fail exits 1 with a message on stderr.

interface Pr {
  number: number;
  url: string;
  head: string;
}

interface State {
  prs: Pr[];
}

const argv = process.argv.slice(2);
const mode = process.env.FAKE_GH_MODE ?? "";
const stateFile = process.env.FAKE_GH_STATE;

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

function listPrs(state: State): void {
  const head = flag("--head");
  const matching = state.prs.filter((p) => p.head === head).map((p) => ({ number: p.number, url: p.url }));
  process.stdout.write(`${JSON.stringify(matching)}\n`);
}

function createPr(state: State): void {
  const repo = mode === "upstream" ? "micromatch/picomatch" : flag("--repo");
  const number = state.prs.reduce((max, p) => Math.max(max, p.number), 0) + 1;
  const url = `https://github.com/${repo}/pull/${number}`;
  state.prs.push({ number, url, head: flag("--head") });
  writeState(state);
  process.stdout.write(`Creating pull request\n${url}\n`);
}

if (stateFile !== undefined) {
  fs.appendFileSync(`${stateFile}.args`, `${JSON.stringify(argv)}\n`);
}
writeState(readState());

if (mode === "fail") {
  process.stderr.write("fake gh: simulated failure\n");
  process.exit(1);
}

const command = `${argv[0]} ${argv[1]}`;
if (command === "pr list") {
  listPrs(readState());
} else if (command === "pr create") {
  createPr(readState());
} else {
  process.stderr.write(`fake gh: unsupported command: ${argv.join(" ")}\n`);
  process.exit(2);
}
