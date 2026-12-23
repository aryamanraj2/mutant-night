/** Asks bash 5, which shares no code with picomatch, the same question a test asked. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface Answer {
  file: string | null;
  input: unknown;
  pattern: unknown;
  options: Record<string, unknown> | null;
  answer: boolean;
  unguarded: boolean | null;
}

export type Verdict =
  | { kind: "agrees" }
  | { kind: "known-rule"; rule: string }
  | { kind: "suspect"; bash: boolean }
  | { kind: "not-checkable"; why: string };

export type TestVerdict = "confirmed" | "known-rule" | "suspect" | "not-checkable";

const BOOLEAN_OPTIONS = new Set(["capture", "strictBrackets", "dot"]);
const FALSE_ONLY_OPTIONS = new Set(["windows", "nobrace", "posix"]);
const EXTGLOB_PREFIXES = new Set(["?", "*", "+", "@", "!"]);
const REGEX_GROUPS = ["(?:", "(?=", "(?!", "(?<"];

const RECURSION_RULE = "picomatch takes risky repeated extglobs as plain text (option maxExtglobRecursion)";
const SAME_TEXT_RULE = "in picomatch a path that is the same text as the pattern always matches";

function textReason(input: unknown, pattern: unknown): string | undefined {
  if (typeof input !== "string" || typeof pattern !== "string") {
    return "the input or the pattern is not a string";
  }
  if (input === "" || pattern === "") {
    return "the input or the pattern is empty";
  }
  if (input.includes("\0") || pattern.includes("\0")) {
    return "the input or the pattern contains a NUL character";
  }
  return undefined;
}

function optionReason(options: Record<string, unknown> | null): string | undefined {
  for (const [name, value] of Object.entries(options ?? {})) {
    const harmless =
      (BOOLEAN_OPTIONS.has(name) && typeof value === "boolean") || (FALSE_ONLY_OPTIONS.has(name) && value === false);
    if (!harmless) {
      return `the option ${JSON.stringify(name)} changes how picomatch matches`;
    }
  }
  return undefined;
}

/** The pattern with every escaped character blanked out, so only unescaped ones are seen. */
function blankEscapes(pattern: string): string {
  return pattern.replace(/\\[\s\S]/g, "__");
}

function hasBraces(bare: string): boolean {
  for (let open = bare.indexOf("{"); open !== -1; open = bare.indexOf("{", open + 1)) {
    const close = bare.indexOf("}", open + 1);
    const body = close === -1 ? "" : bare.slice(open + 1, close);
    if (body.includes(",") || body.includes("..")) {
      return true;
    }
  }
  return false;
}

function hasRegexGroup(pattern: string, bare: string): boolean {
  if (REGEX_GROUPS.some((group) => pattern.includes(group))) {
    return true;
  }
  return [...bare].some((c, i) => c === "(" && !EXTGLOB_PREFIXES.has(bare.charAt(i - 1)));
}

function hasBarePipe(bare: string): boolean {
  let depth = 0;
  for (const c of bare) {
    if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
    } else if (c === "|" && depth <= 0) {
      return true;
    }
  }
  return false;
}

function patternReason(pattern: string): string | undefined {
  const bare = blankEscapes(pattern);
  if (pattern.includes('"') || pattern.includes("'")) {
    return "the pattern contains a quote, which bash takes as text";
  }
  if (hasBraces(bare)) {
    return "the pattern has a brace list or range, which bash does not expand from a variable";
  }
  if (pattern.startsWith("!") && pattern.charAt(1) !== "(") {
    return "the pattern starts with !, and negation is picomatch's own";
  }
  if (hasRegexGroup(pattern, bare)) {
    return "the pattern has a regular expression group";
  }
  if (hasBarePipe(bare)) {
    return "the pattern has a | outside parentheses";
  }
  if (pattern.includes("[:")) {
    return "the pattern has a POSIX class, which picomatch leaves off by default";
  }
  return undefined;
}

function inputReason(input: string): string | undefined {
  const unnamable = input.split("/").some((part) => part === "" || part === "." || part === "..");
  return unnamable ? "the input cannot be the name of a file in an empty directory" : undefined;
}

/** Why bash cannot be asked about this answer, or undefined when it can. */
export function notCheckable(a: Answer): string | undefined {
  return (
    textReason(a.input, a.pattern) ??
    optionReason(a.options) ??
    patternReason(a.pattern as string) ??
    inputReason(a.input as string)
  );
}

// Both scripts are fixed text. Input and pattern only ever arrive as positional arguments.
const TEXT_SCRIPT = "shopt -s extglob; if [[ $1 == $2 ]]; then echo yes; else echo no; fi";
const FILE_SCRIPT = String.raw`shopt -s extglob globstar nullglob; [[ $3 == dot ]] && shopt -s dotglob; IFS=; r=no; for m in $2; do if [[ $m == "$1" ]]; then r=yes; fi; done; echo $r`;

const BASH_TIMEOUT_MS = 5000;

/** Where bash is usually installed. Never taken from an argument or a setting. */
export const BASH_PLACES: readonly string[] = [
  "/opt/homebrew/bin/bash",
  "/usr/local/bin/bash",
  "/usr/bin/bash",
  "/bin/bash",
];

/** The version of the bash at `bash`, or undefined when it does not say. */
export function bashVersion(bash: string): string | undefined {
  const result = spawnSync(bash, ["--noprofile", "--norc", "-c", 'echo "$BASH_VERSION"'], {
    env: { LC_ALL: "en_US.UTF-8" },
    encoding: "utf8",
    timeout: BASH_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** The first candidate that is bash 5 or newer. */
export function findBash(candidates: readonly string[] = BASH_PLACES): string | undefined {
  return candidates.find((bash) => Number.parseInt(bashVersion(bash) ?? "", 10) >= 5);
}

function runScript(bash: string, script: string, args: string[], cwd?: string): boolean | undefined {
  const result = spawnSync(bash, ["--noprofile", "--norc", "-c", script, "judge", ...args], {
    cwd,
    env: { LC_ALL: "en_US.UTF-8" },
    encoding: "utf8",
    timeout: BASH_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  if (result.status !== 0) {
    return undefined;
  }
  const said = result.stdout.trim();
  if (said === "yes") {
    return true;
  }
  return said === "no" ? false : undefined;
}

/** Filename expansion against a new directory that holds only the input. */
function askWithFile(bash: string, input: string, args: string[]): boolean | undefined {
  const dir = mkdtempSync(path.join(tmpdir(), "cross-judge-"));
  try {
    const file = path.resolve(dir, input);
    if (!file.startsWith(dir + path.sep)) {
      return undefined;
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "");
    return runScript(bash, FILE_SCRIPT, args, dir);
  } catch {
    // For example a name too long for the file system.
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Does bash match the input against the pattern? Undefined when bash gives no answer. */
export function askBash(bash: string, input: string, pattern: string, dot: boolean): boolean | undefined {
  const args = [input, pattern, dot ? "dot" : ""];
  // A pattern with nothing special names exactly one text, and [[ ]] compares that exactly. Filename
  // expansion would not: bash leaves such a word as it is, backslashes and all.
  const oneText = !/[*?[(]/.test(blankEscapes(pattern));
  // In [[ ]] a star crosses slashes and matches a leading dot, so those cases need a real file.
  const noPath = !input.includes("/") && !pattern.includes("/") && !input.startsWith(".");
  return oneText || noPath ? runScript(bash, TEXT_SCRIPT, args) : askWithFile(bash, input, args);
}

export function judge(bash: string, a: Answer): Verdict {
  const why = notCheckable(a);
  if (why !== undefined) {
    return { kind: "not-checkable", why };
  }
  const said = askBash(bash, a.input as string, a.pattern as string, a.options?.dot === true);
  if (said === undefined) {
    return { kind: "not-checkable", why: "bash gave no answer" };
  }
  if (said === a.answer) {
    return { kind: "agrees" };
  }
  if (a.unguarded === said) {
    return { kind: "known-rule", rule: RECURSION_RULE };
  }
  if (a.input === a.pattern && a.answer) {
    return { kind: "known-rule", rule: SAME_TEXT_RULE };
  }
  return { kind: "suspect", bash: said };
}

/** One verdict for a test from the verdicts on its answers: the most worrying one wins. */
export function testVerdict(verdicts: Verdict[]): TestVerdict {
  const has = (kind: Verdict["kind"]): boolean => verdicts.some((v) => v.kind === kind);
  if (has("suspect")) {
    return "suspect";
  }
  if (has("known-rule")) {
    return "known-rule";
  }
  return has("agrees") ? "confirmed" : "not-checkable";
}
