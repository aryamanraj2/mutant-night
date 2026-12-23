import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { askBash, findBash, judge, notCheckable, testVerdict } from "../src/cross/judge.ts";
import type { Answer, Verdict } from "../src/cross/judge.ts";

const found = findBash();
if (found === undefined) {
  throw new Error("these tests need bash 5 or newer");
}
const BASH: string = found;

function answerFor(over: Partial<Answer>): Answer {
  return { file: "a.js", input: "a", pattern: "*", options: null, answer: true, unguarded: null, ...over };
}

function reason(over: Partial<Answer>): string | undefined {
  return notCheckable(answerFor(over));
}

test("input and pattern must be non-empty strings without NUL", () => {
  assert.equal(reason({}), undefined);
  assert.match(reason({ input: 1 }) ?? "", /not a string/);
  assert.match(reason({ pattern: ["a"] }) ?? "", /not a string/);
  assert.match(reason({ input: "" }) ?? "", /empty/);
  assert.match(reason({ pattern: "" }) ?? "", /empty/);
  assert.match(reason({ input: "a\0" }) ?? "", /NUL/);
  assert.match(reason({ pattern: "a\0" }) ?? "", /NUL/);
});

test("only options that leave matching alone are checkable, and the reason names the option", () => {
  for (const options of [
    {},
    { capture: true, strictBrackets: false, dot: true },
    { windows: false, nobrace: false, posix: false },
  ]) {
    assert.equal(reason({ options }), undefined);
  }
  for (const [name, value] of [
    ["nocase", true],
    ["windows", true],
    ["nobrace", true],
    ["posix", true],
    ["dot", "yes"],
    ["onMatch", "<function>"],
  ] as const) {
    assert.equal(reason({ options: { [name]: value } }), `the option "${name}" changes how picomatch matches`);
  }
});

test("patterns bash reads differently are not checkable, each next to one that is", () => {
  const cases: Array<[RegExp, string, string]> = [
    [/quote/, '"a"', "a"],
    [/quote/, "a'", "a"],
    [/brace/, "{a,b}", "\\{a,b}"],
    [/brace/, "x{1..3}", "x{1}"],
    [/brace/, "{a,b}", "{a\\,b}"],
    [/brace/, "{}{a,b}", "{a,b"],
    [/starts with !/, "!a", "!(a)"],
    [/regular expression group/, "(a|b)", "@(a|b)"],
    [/regular expression group/, "x(a)", "x?(a)"],
    [/regular expression group/, "\\*(a)", "*(a)"],
    [/regular expression group/, "@(?:a)", "@(a)"],
    [/regular expression group/, "@(?=a)", "+(a)"],
    [/regular expression group/, "@(?!a)", "!(a)"],
    [/regular expression group/, "@(?<a)", "\\(a\\)"],
    [/outside parentheses/, "a|b", "a\\|b"],
    [/outside parentheses/, "@(a)|b", "@(a|b)"],
    [/POSIX/, "[[:alpha:]]", "[a:]"],
  ];
  for (const [why, bad, good] of cases) {
    assert.match(reason({ pattern: bad }) ?? "", why, bad);
    assert.equal(reason({ pattern: good }), undefined, good);
  }
});

test("an input that cannot be a file name in an empty directory is not checkable", () => {
  for (const input of ["/a", "a/", "a//b", ".", "..", "a/./b", "a/../b"]) {
    assert.match(reason({ input }) ?? "", /name of a file/, input);
  }
  for (const input of [".a", "a/.b", "a/b", "...", "a..b"]) {
    assert.equal(reason({ input }), undefined, input);
  }
});

test("bash matches like a shell: slashes, leading dots, extglobs and literal paths", () => {
  const cases: Array<[string, string, boolean, boolean]> = [
    ["abc", "a*", false, true],
    ["x/ya", "*", false, false],
    ["a/b", "a/*", false, true],
    ["a/b/c", "a/*", false, false],
    ["a/b/c", "a/**", false, true],
    ["a/b/c.js", "**/*.js", false, true],
    [".a", "*", false, false],
    [".a", "*", true, true],
    ["a/.b", "a/*", false, false],
    ["a/.b", "a/*", true, true],
    ["a/b.txt", "a/b.txt", false, true],
    ["a/b.txt", "a/c.txt", false, false],
    ["x/y/b", "!(a)/b", false, false],
    ["x/b", "!(a)/b", false, true],
    ["abab", "+(ab)", false, true],
    ["abc", "@(a|b)", false, false],
    ["a b", "a ?", false, true],
    ["a b/c", "a b/*", false, true],
    ["x/a*", "x/a\\*", false, true],
    ["x/ab", "x/a\\*", false, false],
    [".a", "\\.a", false, true],
    ["a/b", "a/b", false, true],
    ["a/[b]", "a/\\[b\\]", false, true],
    ["x/a*", "*/a\\*", false, true],
    ["x/ab", "*/a\\*", false, false],
  ];
  for (const [input, pattern, dot, expected] of cases) {
    assert.equal(askBash(BASH, input, pattern, dot), expected, `${input} against ${pattern}, dot ${dot}`);
  }
});

test("input and pattern are data: nothing in them is run", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-cross-judge-"));
  try {
    const marker = path.join(dir, "pwned");
    const nasty = ["$(touch pwned)", "; touch pwned", "`touch pwned`", `$(touch ${marker})`, `\`touch ${marker}\``];
    for (const text of nasty) {
      // A pattern is matched against itself or against something else; either way bash only reads it.
      assert.equal(askBash(BASH, "x", text, false), false, text);
      assert.notEqual(askBash(BASH, text, text, false), undefined, text);
    }
    assert.ok(!fs.existsSync(marker));
    assert.ok(!fs.existsSync("pwned"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("askBash gives no answer for a path outside its directory or a name the system refuses", () => {
  assert.equal(askBash(BASH, "../escape", "*/*", false), undefined);
  assert.equal(askBash(BASH, `${"a".repeat(300)}/b`, "*/b", false), undefined);
});

test("a bash that hangs, fails or prints something else gives no answer", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-cross-fake-"));
  try {
    const bodies = { hangs: "exec sleep 30", talks: "echo maybe", fails: "echo yes; exit 1" };
    for (const [name, body] of Object.entries(bodies)) {
      const script = path.join(dir, name);
      fs.writeFileSync(script, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      assert.equal(askBash(script, "a", "*", false), undefined, name);
      assert.deepEqual(judge(script, answerFor({})), { kind: "not-checkable", why: "bash gave no answer" });
    }
    assert.equal(askBash(path.join(dir, "missing"), "a", "*", false), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findBash takes the first candidate that says it is bash 5 or newer", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-cross-find-"));
  try {
    const program = (name: string, body: string): string => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return file;
    };
    const unfit = [
      path.join(dir, "missing"),
      program("old", "echo '3.2.57(1)-release'"),
      program("no-bash", "echo hello"),
      program("silent", "exit 0"),
      program("fails", "echo '5.2.0(1)-release'; exit 1"),
    ];
    const newer = program("newer", "echo '6.0.0(1)-release'");
    assert.equal(findBash(unfit), undefined);
    assert.equal(findBash([...unfit, newer, BASH]), newer);
    assert.equal(findBash([...unfit, BASH, newer]), BASH);
    assert.equal(findBash([]), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("judge gives every kind of verdict", () => {
  assert.deepEqual(judge(BASH, answerFor({})), { kind: "agrees" });
  assert.deepEqual(judge(BASH, answerFor({ input: ".a", options: { dot: true } })), { kind: "agrees" });
  assert.deepEqual(judge(BASH, answerFor({ input: ".a" })), { kind: "suspect", bash: false });
  assert.deepEqual(judge(BASH, answerFor({ pattern: "{a,b}" })), {
    kind: "not-checkable",
    why: "the pattern has a brace list or range, which bash does not expand from a variable",
  });

  const risky = judge(BASH, answerFor({ input: "*", pattern: "+(\\*|\\*\\*)", answer: false, unguarded: true }));
  assert.equal(risky.kind, "known-rule");
  assert.match(risky.kind === "known-rule" ? risky.rule : "", /maxExtglobRecursion/);

  const same = judge(BASH, answerFor({ input: "[a]", pattern: "[a]" }));
  assert.equal(same.kind, "known-rule");
  assert.match(same.kind === "known-rule" ? same.rule : "", /same text/);

  // The same-text rule explains a match, not a refusal.
  assert.deepEqual(judge(BASH, answerFor({ input: "a", pattern: "a", answer: false })), { kind: "suspect", bash: true });
});

test("the most worrying verdict of a test wins", () => {
  const agrees: Verdict = { kind: "agrees" };
  const rule: Verdict = { kind: "known-rule", rule: "r" };
  const suspect: Verdict = { kind: "suspect", bash: true };
  const unknown: Verdict = { kind: "not-checkable", why: "w" };
  assert.equal(testVerdict([agrees, unknown, rule, suspect]), "suspect");
  assert.equal(testVerdict([agrees, unknown, rule]), "known-rule");
  assert.equal(testVerdict([unknown, agrees]), "confirmed");
  assert.equal(testVerdict([unknown]), "not-checkable");
  assert.equal(testVerdict([]), "not-checkable");
});
