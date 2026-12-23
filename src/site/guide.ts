import { escapeHtml } from "../report/escape.ts";
import type { Night } from "../report/night.ts";
import type { Recount } from "./site-client.ts";

export const REPO_URL = "https://github.com/aryamanraj2/mutant-night";
export const REPORT = "runs/night2/morning-report-lights.html";
const SONAR_URL = "https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night";
const MERGED_URL = "https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged+merged%3A2026-12-22T18%3A30%3A00Z..2026-12-23T00%3A31%3A00Z";

export function n(value: number): string {
  return value.toLocaleString("en-GB");
}

export function link(label: string, href: string): string {
  return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

/** Only says what the night proves: every crash has a way back, and no test was accepted twice. */
export function crashNote(night: Night): string {
  const back = night.crashes.length > 0 && night.crashes.every((c) => c.backAt !== null);
  const once = night.acceptedTwice === 0;
  if (back) {
    return once ? "It came back every time, and no test was accepted twice." : "It came back every time.";
  }
  return once ? "No test was accepted twice." : "";
}

/** A pen drawing. Every line is drawn once, in the order given. */
function pen(name: string, w: number, h: number, lines: string[], more = ""): string {
  const paths = lines.map((d, i) => `<path pathLength="1" style="--i:${i}" d="${d}"/>`).join("");
  return `<svg class="pen ${name}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${paths}${more}</svg>`;
}

const LOOP = ["M14 86C6 52 26 20 56 28C80 35 68 64 50 54C32 42 62 8 110 15", "M95 4L111 15L98 29"];
const SWEEP = ["M112 12C104 42 70 58 13 48", "M28 35L12 48L30 60"];
const TICK = ["M10 34C8 22 12 12 22 6", "M11 8L23 5L25 17"];
const MAC = ["M17 54C16 38 16 22 17 8Q17 5 21 5L90 4Q94 4 94 8C95 22 95 38 94 53", "M5 55L106 54Q104 65 97 65L14 66Q7 65 5 55Z"];
const PHONE = ["M11 4Q5 5 5 11L4 60Q4 67 11 67L33 67Q40 67 40 60L40 11Q40 4 33 4Z"];
const MAC_LIGHTS = '<path class="ink" d="M42 4L69 4L68 11Q68 14 64 14L47 14Q43 14 43 11Z"/><g class="ink"><circle cx="47" cy="23" r="2.6"/><circle cx="56" cy="27" r="3"/><circle cx="65" cy="22" r="2.6"/><circle cx="41" cy="33" r="3"/><circle cx="51" cy="38" r="3"/><circle cx="62" cy="36" r="3"/><circle cx="71" cy="32" r="3"/></g>';
const PHONE_LIGHTS = '<path class="ink" d="M17 10H28Q31 10 31 13T28 16H17Q14 16 14 13T17 10Z"/><g class="ink"><circle cx="17" cy="25" r="2.4"/><circle cx="25" cy="28" r="2.6"/><circle cx="31" cy="24" r="2.2"/><circle cx="14" cy="35" r="2.6"/><circle cx="22" cy="38" r="2.6"/><circle cx="31" cy="35" r="2.6"/></g>';

/** What somebody would write on the screen with a pen: this notch is a picture, the app uses the real one. */
export function notes(): string {
  return [
    '<aside class="hand notch-note" aria-label="About the notch">',
    pen("loop", 124, 92, LOOP),
    '<p><span>On your Mac, this comes out of the real notch.</span> <span>On your iPhone, out of the Dynamic Island.</span></p>',
    `<div>${pen("mac-pen", 111, 70, MAC, MAC_LIGHTS)}${pen("phone-pen", 45, 71, PHONE, PHONE_LIGHTS)}</div>`,
    "</aside>",
    '<aside class="hand dots-note" aria-label="About the lights">',
    pen("sweep", 124, 70, SWEEP),
    "<p>Every dot is a bug we planted and the old tests missed. Pick one.</p>",
    "</aside>",
  ].join("\n");
}

function picture(name: string): string {
  const dot = (kind: string): string => `<i class="${kind}"></i>`;
  const pictures: Record<string, string> = {
    plant: "<code>a <s>&amp;&amp;</s> <b>||</b> b</code>",
    miss: "<code>1998 passing</code>",
    write: "<code>bug in: <b>fails</b><br>bug out: passes</code>",
    merge: `<span class="row">${["on", "off", "on", "on", "new", "off", "on"].map(dot).join("")}</span>`,
  };
  return `<div class="picture" aria-hidden="true">${pictures[name]}</div>`;
}

function howItWorks(): string {
  const steps = [
    ["plant", "Plant a bug.", "The crew changes one small thing in your code.", "just like a tired person would"],
    ["miss", "Run the old tests.", "If they still pass, nobody would have noticed.", "all green, and the bug is in"],
    ["write", "Tirion writes a test.", "It must fail with the bug and pass without it.", "one bug, one test"],
    ["merge", "SonarQube decides.", "Only if it passes is the test merged. A light turns on.", "the same rules every time"],
  ];
  const items = steps.map(([name, title, text, note]) => `<li>${picture(name)}<h3>${title}</h3><p>${text}</p><p class="hand">${pen("tick", 32, 40, TICK)}${note}</p></li>`);
  return `<ol class="how">\n${items.join("\n")}\n</ol>`;
}

/** The judges' part: how it works in four steps, then the questions they score, each with its proof. */
export function judges(night: Night, recount: Recount): string {
  const c = night.counts;
  const rows: Array<[string, string, Array<[string, string]>]> = [
    [
      "Is Tirion the main tool?",
      "Yes. Tirion built the crew from numbered prompts. At night the crew runs Tirion again, and it writes every test the crew keeps.",
      [["The prompts", `${REPO_URL}/tree/main/docs/prompts`], ["Every AI tool we used", `${REPO_URL}#ai-tools-used`]],
    ],
    [
      "Does SonarQube really stop anything?",
      "It stopped three of our own pull requests with seven findings, and Tirion fixed them all. Later, in a drill, we planted a bad test. SonarQube rejected it, and Tirion wrote a better one.",
      [["The three times", `${REPO_URL}#sonarqube-stopped-us-three-times`], ["The drill", `${REPO_URL}#sonarqube-rejects-a-test-a-drill`], ["Our SonarQube project", SONAR_URL]],
    ],
    [
      "What does Omega do?",
      `It passes the work from agent to agent and saves every step. A script killed the crew ${n(night.crashes.length)} times that night. ${crashNote(night)}`,
      [["Kill it yourself", "#plug"], ["The night's log", `${REPO_URL}/blob/main/runs/night2/night-shift.log`], ["How the crew works", `${REPO_URL}#how-it-works`]],
    ],
    [
      "How do they work together?",
      "Tirion writes, SonarQube decides. Each test gets its own pull request, and it is merged only after SonarQube passed that exact commit.",
      [[`${n(c.caught)} pull requests merged that night`, MERGED_URL]],
    ],
    [
      "Would a team leave it running?",
      `It only adds tests and never touches production code. When it cannot catch a bug it asks: ${n(c.needsYou)} are waiting for a person.`,
      [["Run it on your code", `${REPO_URL}#run-it`], ["Are the new tests right? We asked bash", `${REPO_URL}#cross-examining-the-tests`]],
    ],
    [
      "Can you trust the numbers?",
      `Every line of the log is chained to the one before, so a change shows. The next day we ran all ${n(c.planted)} bugs again, and the new tests catch ${n(recount.caught)} of the ${n(c.lights)}.`,
      [["Check the log", `${REPO_URL}#report-and-verify`], ["The second count", "#recount"]],
    ],
    [
      "And the morning report?",
      "It opens by itself when you come back to your Mac, and it starts with what went wrong.",
      [["Read it", REPORT], ["See it on the Mac and the iPhone", "#morning"]],
    ],
  ];
  const items = rows.map(
    ([question, answer, links]) => `<li><h3>${question}</h3><div><p>${answer}</p><nav aria-label="${question}">${links.map(([l, h]) => link(l, h)).join("\n")}</nav></div></li>`,
  );
  return [
    '<section class="wide guide" id="judges"><h2>Judges, start here.</h2>',
    '<p class="lead">The whole project in one minute. This is what happens to each bug, all night, with nobody at the keyboard.</p>',
    howItWorks(),
    '<h3 class="ask">What you are here to find out</h3>',
    `<ul class="judges">\n${items.join("\n")}\n</ul></section>`,
  ].join("\n");
}
