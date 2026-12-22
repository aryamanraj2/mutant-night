import fs from "node:fs";
import path from "node:path";

// Stand-in for `tirion --prompt ... --format result-json`. Behaviour comes from FAKE_TIRION_MODE.
// FAKE_TIRION_STATE names a call-counter file; "<state>.args" gets one JSON argv line per call and
// "<state>.seen" gets one line per `fail` call saying whether a leftover file from a prior call existed.

const argv = process.argv.slice(2);
const mode = process.env.FAKE_TIRION_MODE ?? "write";
const stateFile = process.env.FAKE_TIRION_STATE;

function flag(name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

const cwd = flag("--cd") ?? process.cwd();
const sessionId = flag("--session-id") ?? "sess_fake";

function recordArgs(): void {
  if (stateFile !== undefined) {
    fs.appendFileSync(`${stateFile}.args`, `${JSON.stringify(argv)}\n`);
  }
}

function nextCallNumber(): number {
  if (stateFile === undefined) {
    return 1;
  }
  const previous = fs.existsSync(stateFile) ? Number(fs.readFileSync(stateFile, "utf8")) : 0;
  fs.writeFileSync(stateFile, String(previous + 1));
  return previous + 1;
}

function printResult(finalText: string): void {
  const result = {
    schema_version: 1,
    session_id: sessionId,
    outcome: { status: "completed" },
    exit_code: 0,
    exit_classification: "success",
    turn_ids: ["turn-1"],
    final_text: finalText,
    stop_reason: "end_turn",
    usage: {},
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

function fail(message: string, code: number): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

function writeKillerTest(): void {
  const dir = path.join(cwd, "test");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "killer.test.js"), "// killer test written by fake-tirion\n");
  printResult("Added test/killer.test.js.");
}

function failLeavingMess(): void {
  const leftover = path.join(cwd, "leftover.txt");
  if (stateFile !== undefined) {
    fs.appendFileSync(`${stateFile}.seen`, `leftover=${fs.existsSync(leftover)}\n`);
  }
  fs.writeFileSync(leftover, "left by a failed attempt\n");
  fail("error: provider request failed: boom", 1);
}

function main(): void {
  recordArgs();
  const call = nextCallNumber();
  switch (mode) {
    case "equivalent":
      printResult("EQUIVALENT: the replacement is unreachable");
      break;
    case "nothing":
      printResult("I could not find a test to add.");
      break;
    case "fail":
      failLeavingMess();
      break;
    case "ratelimit-then-write":
      if (call === 1) {
        fail("error: 429 rate limit exceeded", 1);
      } else {
        writeKillerTest();
      }
      break;
    case "exit75-then-write":
      if (call === 1) {
        fail("error: connection lost", 75);
      } else {
        writeKillerTest();
      }
      break;
    case "ratelimit-forever":
      fail("error: 429 rate limit exceeded", 1);
      break;
    case "exit75-forever":
      fail("error: connection lost", 75);
      break;
    case "model-missing":
      fail("provider request failed: Claude's service couldn't find the model gpt-6-luna · choose another model", 1);
      break;
    case "servererror-then-write":
      if (call === 1) {
        fail("provider stream failed: claude-plan had a server error · try again", 1);
      } else {
        writeKillerTest();
      }
      break;
    case "planlimit-twice-then-write":
      if (call <= 2) {
        fail("claude-plan is out of quota; choose another model", 1);
      } else {
        writeKillerTest();
      }
      break;
    case "badflags":
      fail("error: unexpected argument", 2);
      break;
    default:
      writeKillerTest();
  }
}

main();
