import { readFileSync } from "node:fs";
import { escapeHtml } from "../report/escape.ts";
import type { Light, Night } from "../report/night.ts";
import { clockText } from "../report/lights.ts";
import { browserSource, inlineJson, PANEL_CSS, panelScript, renderPanel } from "../report/panel.ts";
import type { Recount } from "./site-client.ts";
import { SITE_CSS } from "./style.ts";

const SITE_URL = "https://aryamanraj2.github.io/mutant-night/";
const REPO_URL = "https://github.com/aryamanraj2/mutant-night";
const SONAR_URL = "https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night";
const MERGED_URL = "https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged+merged%3A2026-12-22T18%3A30%3A00Z..2026-12-23T00%3A31%3A00Z";
const REPORT = "runs/night2/morning-report-lights.html";
const DESCRIPTION =
  "Mutant Night is a crew of AI agents that works while you sleep. It plants small bugs in your code, finds the ones your tests miss, and has Tirion write a test that catches each one.";

function n(value: number): string {
  return value.toLocaleString("en-GB");
}

function link(label: string, href: string): string {
  return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

function button(label: string, href: string, fill = false): string {
  return `<a class="button${fill ? " fill" : ""}" href="${escapeHtml(href)}">${label}</a>`;
}

/** Only says what the night proves: every crash has a way back, and no test was accepted twice. */
function crashNote(night: Night): string {
  const back = night.crashes.length > 0 && night.crashes.every((c) => c.backAt !== null);
  const once = night.acceptedTwice === 0;
  if (back) {
    return once ? "It came back every time, and no test was accepted twice." : "It came back every time.";
  }
  return once ? "No test was accepted twice." : "";
}

/** The menu bar of the Mac this page pretends to be, with the app running in its notch. */
function menu(): string {
  return [
    '<header class="menu"><div>',
    '<a class="app" href="#night"><b>Mutant Night</b></a>',
    '<a class="more tuck" href="#crew">The crew</a>',
    '<a class="more tuck" href="#plug">Pull the plug</a>',
    '<a class="more tuck" href="#morning">The morning</a>',
    '</div><div class="right">',
    `<a class="more tuck" href="${REPO_URL}">GitHub</a>`,
    '<a href="#judges">Judges<span class="more">, start here</span></a>',
    '</div><span id="bar-clock"></span></header>',
    `<a id="notch" href="#night" aria-label="Back to the lights"><span id="ear">${"<i></i>".repeat(6)}</span><span id="count"></span></a>`,
  ].join("\n");
}

function hero(): string {
  return [
    '<section class="hero">',
    "<h2>Your tests pass.<br>These bugs got through anyway.</h2>",
    '<p class="lead">Mutant Night is a crew of AI agents that works while you sleep. It plants small bugs in your code, finds the ones your tests miss, and has Tirion write a test that catches each one. Nothing is merged until SonarQube passes it.</p>',
    `<div class="actions">${button("Read the morning report", REPORT, true)}${button("Judges, start here", "#judges")}</div>`,
    "</section>",
  ].join("\n");
}

function step(title: string, text: string): string {
  return `<section class="step"><h2>${title}</h2><p class="lead">${text}</p></section>`;
}

/** The one bug whose first test was sent back: the page follows it through the checks. */
function sentBackLight(night: Night): { light: Light; tip: string; sentAt: string; caughtAt: string } {
  const back = night.sentBack[0];
  const light = night.lights.find((l) => l.key === back?.key);
  if (light?.at == null || back.advice === null) {
    throw new Error("the page follows a test that was sent back, coached and then accepted, and this night has none");
  }
  const name = (at: string): string => clockText(Date.parse(at), night.timeZone);
  return { light, tip: back.advice.split(/[,.]/)[0], sentAt: name(back.at), caughtAt: name(light.at) };
}

function stage(night: Night, recount: Recount): string {
  const c = night.counts;
  const file = `<code>${escapeHtml(night.target?.file ?? "the code")}</code>`;
  const tested = recount.tested.split("1").length - 1;
  const { light, tip, sentAt, caughtAt } = sentBackLight(night);
  const end = clockText(Date.parse(night.end ?? ""), night.timeZone);
  return [
    '<div class="stage" id="stage"><div class="pin"><canvas id="stage-canvas" aria-hidden="true"></canvas>',
    step(`We planted ${n(c.planted)} small bugs.`, `One at a time, in ${file}. Each dot is one of them, in the order of the file.`),
    step(`The old tests noticed ${n(c.planted - c.lights)}.`, `${n(c.lights)} got past them.`),
    step(`${n(tested)} of those sit in tested code.`, "The old tests run those lines and still miss the bug. A coverage report would not have shown them."),
    step("Take one bug.", `Line ${light.line}. <code>${escapeHtml(light.source ?? "")}</code> became <code>${escapeHtml(light.change)}</code>, and every old test still passed.`),
    step("Tirion writes a test for it.", "The Hunter runs Tirion without a window, in its own copy of the code. Then come six fixed checks. None of them is a model."),
    step("Check 4 says no.", `With the bug in the code, the new test has to fail. This one passed. Sent back at ${sentAt}.`),
    step("The Coach reads why.", `Its tip for the next try starts with “${escapeHtml(tip)}”.`),
    step("The next test gets through.", `Check 6 is SonarQube, on a real pull request. Nothing is merged before it passes. Caught at ${caughtAt}.`),
    step(`That was one.<br>The night caught ${n(c.caught)}.`, `${n(c.needsYou)} more need a person. The other ${n(c.open)} were still open at ${end}, when the night ran out.`),
    "</div></div>",
  ].join("\n");
}

function crew(): string {
  const roles = [
    ["Saboteur", "Plants the bugs with StrykerJS and queues the ones no test noticed."],
    ["Hunter", "Runs Tirion. Tirion writes one test for one bug and proves it."],
    ["Auditor", "Not a model. Six fixed checks, and the last one is the SonarQube quality gate on a real pull request."],
    ["Coach", "Reads a rejected test and gives the Hunter a tip for the next try."],
    ["Insomnia", "Kills the crew at random, all night, to prove that it gets up again."],
  ];
  return [
    '<section class="crew wide" id="crew"><h2>Who does what.</h2>',
    '<p class="lead">The crew runs on Omega. Every step is saved before the next one starts, so whoever comes back knows where to go on.</p>',
    `<dl>${roles.map(([name, job]) => `<div><dt>${name}</dt><dd>${job}</dd></div>`).join("\n")}</dl>`,
    "</section>",
  ].join("\n");
}

const PLUG_COMMANDS = [
  "git clone https://github.com/aryamanraj2/mutant-night && cd mutant-night && npm ci",
  "export NIGHT_RUNS_DIR=/tmp/mutant-night-plug",
  "FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20",
];

function plug(night: Night): string {
  return [
    '<section class="plug wide" id="plug"><h2>Pull the plug.</h2>',
    `<p class="lead">A script killed the whole crew ${n(night.crashes.length)} times that night. ${crashNote(night)} <span class="js">Press the button and watch the notch: each press replays the next kill from the log.</span></p>`,
    '<canvas id="plug-canvas" aria-hidden="true"></canvas>',
    '<div class="actions"><button type="button" class="button fill" id="kill">Kill the crew</button><p id="plug-status" aria-live="polite"></p></div>',
    '<div class="real"><h3>Now do it for real</h3>',
    "<p>No keys, no accounts. The practice crew hunts made-up bugs. Close the terminal in the middle of a job, open a new one in the same folder, and run the last two lines again.</p>",
    `<pre tabindex="0"><code id="commands">${escapeHtml(PLUG_COMMANDS.join("\n"))}</code></pre>`,
    '<button type="button" class="button" id="copy">Copy</button></div>',
    "</section>",
  ].join("\n");
}

function devices(): string {
  const film = (id: string, label: string): string =>
    `<video id="${id}" muted loop playsinline preload="metadata" poster="docs/site/${id}.jpg" src="docs/site/${id}.mp4" aria-label="${label}"></video>`;
  return [
    '<div class="devices" id="films-box">',
    `<div class="mac"><div class="screen">${film("film-mac", "Screen recording of a Mac: the lights pour out of the notch and the night plays back")}</div></div>`,
    `<div class="phone">${film("film-phone", "Screen recording of an iPhone: the same lights, then the Dynamic Island and the Lock Screen")}</div>`,
    "</div>",
    '<div class="wide under"><p>Both are recordings of the real apps with the real night, the iPhone in a simulator. The iPhone reads the report from the Mac when you open it.</p><button type="button" class="button" id="films">Pause the recordings</button></div>',
  ].join("\n");
}

function morning(night: Night): string {
  const end = clockText(Date.parse(night.end ?? ""), night.timeZone);
  return [
    `<section class="wide"><h2>${end}. Good morning.</h2>`,
    '<p class="lead">Once somebody is at the Mac, the report comes out of the notch by itself. On the iPhone it comes out of the Dynamic Island. All of them read one file, so the numbers cannot differ.</p>',
    `<div class="actions">${button("Read the morning report", REPORT, true)}</div></section>`,
    devices(),
  ].join("\n");
}

function counted(night: Night, recount: Recount): string {
  const c = night.counts;
  const left = c.lights - recount.caught - c.needsYou;
  return [
    '<section class="wide block" id="recount"><h2>Then we counted again.</h2>',
    `<p class="lead">The crew only counts the bugs it hunted. The next day we ran all ${n(c.planted)} against the new tests. The score is ${recount.score.toFixed(1)}% now. Before the night it was ${(night.score.before ?? 0).toFixed(1)}%.</p>`,
    `<div class="plate"><canvas id="recount-canvas" aria-hidden="true"></canvas><p><span id="recount-count">${n(recount.caught)}</span> of ${n(c.lights)} caught</p></div>`,
    '<ul class="left">',
    `<li><h3>${n(c.needsYou)} need a person</h3><p>No test of the night catches them. The Hunter thinks no test can catch ${n(c.judged)} of them. Please check.</p></li>`,
    `<li><h3>${n(left)} are still open</h3><p>Six hours were not enough. The crew goes on where it stopped.</p></li>`,
    `<li><h3>2 were checked wrongly</h3><p>Check 4 used a slightly different bug for them. Both tests catch the right one too, and ${link("the check is fixed", `${REPO_URL}/pull/38`)}.</p></li>`,
    "</ul></section>",
  ].join("\n");
}

function judges(night: Night): string {
  const rows: Array<[string, string, Array<[string, string]>]> = [
    [
      "Tirion and SonarQube",
      "Tirion built the crew from numbered prompts. SonarQube stopped three of its pull requests with seven findings, and Tirion fixed them all.",
      [["Where SonarQube stopped us", `${REPO_URL}#sonarqube-stopped-us-three-times`], ["The prompts", `${REPO_URL}/tree/main/docs/prompts`], ["SonarQube project", SONAR_URL]],
    ],
    [
      "Omega",
      `Six hours without a person. ${n(night.crashes.length)} kills. ${crashNote(night)}`,
      [["The night's log", `${REPO_URL}/blob/main/runs/night2/night-shift.log`], ["How the crew works", `${REPO_URL}#how-it-works`]],
    ],
    [
      "The two together",
      "Tirion writes every test the crew keeps. Each one is merged only after SonarQube passed that exact commit.",
      [[`${n(night.counts.caught)} pull requests merged that night`, MERGED_URL]],
    ],
    [
      "Would a team leave it running?",
      "It only adds tests and never touches production code. The report starts with what went wrong.",
      [["Morning report", REPORT], ["Are the new tests right? We asked bash", `${REPO_URL}#cross-examining-the-tests`], ["Run it on your code", `${REPO_URL}#run-it`]],
    ],
    ["Pull the plug", "Three commands. No keys, no accounts.", [["Try it", "#plug"], ["Code on GitHub", REPO_URL]]],
  ];
  const items = rows.map(
    ([name, text, links]) => `<li><h3>${name}</h3><div><p>${text}</p><nav aria-label="${name}">${links.map(([l, h]) => link(l, h)).join("\n")}</nav></div></li>`,
  );
  return `<section class="wide block" id="judges"><h2>Judges, start here.</h2>\n<ul class="judges">\n${items.join("\n")}\n</ul></section>`;
}

function head(): string {
  const description = escapeHtml(DESCRIPTION);
  return [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    "<title>Mutant Night</title>",
    '<meta name="theme-color" content="#000000">',
    `<meta name="description" content="${description}">`,
    '<meta property="og:title" content="Mutant Night">',
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${SITE_URL}">`,
    `<meta property="og:image" content="${SITE_URL}docs/images/notch-finished.png">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<style>${PANEL_CSS}${SITE_CSS}</style>`,
  ].join("\n");
}

function siteScript(): string {
  const parts = ["../report/lights.ts", "../site/scenes.ts", "../site/site-client.ts"].map(browserSource);
  return `(()=>{"use strict";\n${parts.join("\n")}\nstartSite(document,window);})();`;
}

/** The whole project page. It is a Mac screen: the app runs in its notch from top to bottom. */
export function renderSite(night: Night, recount: Recount): string {
  return [
    "<!doctype html>",
    `<html lang="en"><head>\n${head()}\n</head><body>`,
    menu(),
    renderPanel(night),
    "<main>",
    hero(),
    stage(night, recount),
    crew(),
    plug(night),
    '<div class="morning" id="morning">',
    morning(night),
    counted(night, recount),
    judges(night),
    '<footer class="wide"><p>Built for the Night Shift hackathon by WeMakeDevs, Sonar and Future AGI. Tirion built the crew, writes its tests and made the first version of this page. Claude Code designed this one, the report and the two apps.</p></footer>',
    "</div>",
    "</main>",
    `<script type="application/json" id="night-data">${inlineJson(night)}</script>`,
    `<script type="application/json" id="recount-data">${inlineJson(recount)}</script>`,
    `<script>${panelScript()}</script>`,
    `<script>${siteScript()}</script>`,
    "</body></html>",
    "",
  ].join("\n");
}

/** Reads the committed night and its recount. */
export function readRun(root: URL): { night: Night; recount: Recount } {
  const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`runs/night2/${name}`, root), "utf8"));
  return { night: read("night.json") as Night, recount: read("recount.json") as Recount };
}
