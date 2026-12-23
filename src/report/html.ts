import type { ReportData } from "./data.ts";
import { escapeHtml } from "./escape.ts";
import { clockText } from "./lights.ts";
import type { Light, Night, SentBack } from "./night.ts";
import { inlineJson, PANEL_CSS, panelScript, renderPanel } from "./panel.ts";
import { localDate } from "./time.ts";

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--fg:#16181c;--mute:#5a616b;--line:#dcdfe5;--amber:#8a5200;--code:#e9ebef}
@media (prefers-color-scheme:dark){:root{--bg:#17181b;--fg:#e9eaec;--mute:#a0a6af;--line:#2d3035;--amber:#ffb340;--code:#24262a}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;overflow-x:clip;background:var(--bg);color:var(--fg);font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:760px;margin:0 auto;padding:52px 24px 72px}
.lead{margin:0;font-size:1.2rem;line-height:1.5;text-wrap:pretty}
.said{margin:16px 0 0;color:var(--mute)}
h2{margin:56px 0 14px;font-size:1.45rem;line-height:1.2;font-weight:650;letter-spacing:-.015em}
h3{margin:32px 0 10px;font-size:1.05rem;font-weight:650}
p{margin:0 0 12px;text-wrap:pretty}
a{color:inherit;text-underline-offset:.18em;text-decoration-thickness:1px}
a:focus-visible,summary:focus-visible{outline:2px solid #2f7de1;outline-offset:3px;border-radius:3px}
.mute{color:var(--mute)}
.rail{display:grid;grid-template-columns:5rem minmax(0,1fr);margin:0;border-top:1px solid var(--line)}
.rail dt,.rail dd{margin:0;padding:12px 0;border-bottom:1px solid var(--line)}
.rail dt{font-variant-numeric:tabular-nums;font-weight:650}
.rail p:last-child{margin:0}
.big dt{font-size:1.7rem;line-height:1.35;letter-spacing:-.02em}
.ask dt{color:var(--amber)}
code{padding:.1em .3em;border-radius:4px;background:var(--code);font:.86em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.swap{margin:0 0 4px;line-height:1.7}.swap del{color:var(--mute);text-decoration-thickness:1px}.swap ins{text-decoration:none}
pre{margin:0 0 14px;padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;background:var(--code);font:.84rem/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
details{margin-top:14px;border-top:1px solid var(--line);padding-top:14px}
summary{cursor:pointer;font-weight:650}
table{width:100%;margin-top:12px;border-collapse:collapse;font-size:.86rem;font-variant-numeric:tabular-nums}
td{padding:4px 12px 4px 0;vertical-align:top;border-bottom:1px solid var(--line)}
td:last-child{padding-right:0;overflow-wrap:anywhere}
footer{margin-top:56px;padding-top:18px;border-top:1px solid var(--line);color:var(--mute);font-size:.9rem}
.bad{color:var(--amber);font-weight:650}
@media (max-width:640px){main{padding:36px 16px 56px}.lead{font-size:1.1rem}.rail{grid-template-columns:3.9rem minmax(0,1fr)}.big dt{font-size:1.45rem}h2{margin-top:44px}}
`;

const GITHUB_PREFIX = "https://github.com/";
const MADE_LATER_MS = 600_000;

export { escapeHtml } from "./escape.ts";

function n(value: number): string {
  return value.toLocaleString("en-GB");
}

function count(value: number, one: string, many: string): string {
  return `${n(value)} ${value === 1 ? one : many}`;
}

/** Escapes text and turns its `backticks` into code. */
function prose(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

function sentence(text: string): string {
  const clean = text.trim();
  const full = /[.!?]$/.test(clean) ? clean : `${clean}.`;
  return prose(full.charAt(0).toUpperCase() + full.slice(1));
}

function pullRequest(url: string | null): string {
  if (url?.startsWith(GITHUB_PREFIX) !== true) {
    return url === null ? "no pull request" : escapeHtml(url);
  }
  return `<a href="${escapeHtml(url)}">pull request ${escapeHtml(url.split("/").at(-1) ?? "")}</a>`;
}

function time(ts: string | null, night: Night): string {
  const ms = Date.parse(ts ?? "");
  return Number.isNaN(ms) ? escapeHtml(ts ?? "") : clockText(ms, night.timeZone);
}

function swap(light: Light): string {
  const from = light.source === null ? "" : `<del><code>${escapeHtml(light.source)}</code></del> became `;
  const to = light.change === "" ? "nothing" : `<ins><code>${escapeHtml(light.change)}</code></ins>`;
  return `<p class="swap">${from}${to}</p>`;
}

function rail(rows: Array<[string, string]>, kind = ""): string {
  const cells = rows.map(([left, right]) => `<dt>${left}</dt><dd>${right}</dd>`);
  return `<dl class="rail ${kind}">\n${cells.join("\n")}\n</dl>`;
}

function lead(night: Night, data: ReportData): string {
  const c = night.counts;
  if (night.demo) {
    return `<p class="lead">This was the practice crew. Its ${n(c.lights)} bugs are made up and nothing was tested, so none of this is a result. It shows how the crew carries on after a crash.</p>`;
  }
  if (night.target === null || c.lights === 0) {
    return '<p class="lead">Good morning. No bug got past the old tests, so there is nothing to report.</p>';
  }
  const file = `<code>${escapeHtml(night.target.file)}</code>`;
  const { before, after } = night.score;
  const score = before === null || after === null ? "" : ` The tests now notice at least ${after.toFixed(1)}% of the planted bugs. Before, it was ${before.toFixed(1)}%.`;
  const merged = data.night.merged === c.caught && c.caught > 0 ? " Each test was merged only after SonarQube passed it." : "";
  return [
    `<p class="lead">Good morning. The crew planted ${count(c.planted, "small bug", "small bugs")} in ${file}, one at a time.`,
    `The old tests noticed ${n(c.planted - c.lights)}. The other ${n(c.lights)} are the lights above.`,
    `Between ${time(night.start, night)} and ${time(night.end, night)} the crew wrote a test that catches ${n(c.caught)} of them.${merged}${score}</p>`,
  ].join("\n");
}

/** The middle one, in whole seconds, so one slow restart does not colour the rest. */
function usualDowntime(night: Night): number | undefined {
  const gaps = night.crashes
    .filter((c) => c.backAt !== null)
    .map((c) => Date.parse(c.backAt ?? "") - Date.parse(c.at))
    .sort((a, b) => a - b);
  return gaps.length === 0 ? undefined : Math.round(gaps[Math.floor(gaps.length / 2)] / 1000);
}

function openRow(night: Night): [string, string] {
  const c = night.counts;
  const parts = [`<p>${c.open === 1 ? "bug is" : "bugs are"} still open.`];
  if (c.neverStarted > 0) {
    parts.push(`${n(c.neverStarted)} ${c.neverStarted === 1 ? "was" : "were"} never started. The night ran out first.`);
  }
  for (const l of night.lights.filter((one) => one.status === "auditing" || one.status === "hunting")) {
    const where = l.status === "auditing" ? "had a test waiting for its check" : "was still being hunted";
    parts.push(`Line ${l.line} ${where} at ${time(night.end, night)}${l.pr === null ? "" : ` (${pullRequest(l.pr)})`}.`);
  }
  if (c.rejected > 0) {
    parts.push(`The Auditor refused the tests for ${n(c.rejected)}.`);
  }
  return [n(c.open), `${parts.join(" ")}</p>`];
}

function stoppedRow(night: Night): [string, string] {
  const stopped = night.lights.filter((l) => l.why === "stopped");
  const asked = stopped.every((l) => l.reason?.includes("requested permission") === true);
  const what = stopped.length === 1 ? "hunt was" : "hunts were";
  const why = asked
    ? `${what} stopped by permission prompts. Tirion asked, and nobody was up to answer.`
    : `${what} stopped after every try failed.`;
  return [n(stopped.length), `<p>${why} They are at the end of <a href="#needs-you">the list below</a>.</p>`];
}

function crashRow(night: Night): [string, string] {
  const total = night.crashes.length;
  const planned = night.crashes.every((c) => c.by === "insomnia");
  const back = night.crashes.filter((c) => c.backAt !== null).length;
  const usual = usualDowntime(night);
  const after = usual === undefined ? "" : ` after ${count(usual, "second", "seconds")}`;
  const cameBack = total === 1 && back === 1 ? `It came back${after}.` : `It came back ${count(back, "time", "times")}${after && `, usually${after}`}.`;
  const twice = night.acceptedTwice === 0 ? "No test was accepted twice." : `${count(night.acceptedTwice, "test was", "tests were")} accepted twice.`;
  const how = planned ? "the crew was killed. We do that on purpose, to see if it gets up again." : "the crew died.";
  return [n(total), `<p>${total === 1 ? "time" : "times"} ${how} ${cameBack} ${twice}</p>`];
}

function wrongSection(night: Night): string {
  const rows: Array<[string, string]> = [];
  if (!night.log.ok) {
    rows.push(["Log", `<p class="bad">The run log does not check out: ${escapeHtml(night.log.error ?? "unknown error")}. Trust nothing on this page until you know why.</p>`]);
  }
  if (night.counts.open > 0) {
    rows.push(openRow(night));
  }
  if (night.counts.stopped > 0) {
    rows.push(stoppedRow(night));
  }
  if (night.sentBack.length > 0) {
    const many = night.sentBack.length > 1;
    rows.push([n(night.sentBack.length), `<p>${many ? "tests were" : "test was"} sent back by the Auditor. <a href="#sent-back">What happened next</a>.</p>`]);
  }
  if (night.crashes.length > 0) {
    rows.push(crashRow(night));
  }
  return `<h2>What went wrong</h2>\n${rows.length === 0 ? "<p>Nothing we know of. That is rare, so look twice.</p>" : rail(rows, "big")}`;
}

function verdict(s: SentBack): string {
  if (s.gate === 4) {
    return "The Auditor puts the bug back in and runs the new test. The test still passes, so it catches nothing. Sent back at gate 4.";
  }
  return `The Auditor sends the test back at gate ${s.gate}: ${sentence(s.reason)}`;
}

function sentBackStory(s: SentBack, night: Night): string {
  const light = night.lights.find((l) => l.key === s.key);
  const rows: Array<[string, string]> = [];
  if (s.startedAt !== null) {
    rows.push([time(s.startedAt, night), `<p>The Hunter starts on line ${s.line}.</p>${light === undefined ? "" : swap(light)}`]);
  }
  rows.push([time(s.at, night), `<p>${verdict(s)}</p>`]);
  if (s.advice !== null) {
    rows.push([time(s.adviceAt, night), `<p>The Coach reads the failed test and has a tip. “${prose(s.advice.split("\n")[0])}”</p>`]);
  }
  if (s.acceptedAt !== null) {
    rows.push([time(s.acceptedAt, night), `<p>The next try catches the bug. SonarQube passes it, and it goes in as ${pullRequest(s.pr)}.</p>`]);
  }
  return rail(rows);
}

function sentBackSection(night: Night): string {
  if (night.sentBack.length === 0) {
    return "";
  }
  const title = night.sentBack.length === 1 ? "The test that was sent back" : "The tests that were sent back";
  return `<h2 id="sent-back">${title}</h2>\n${night.sentBack.map((s) => sentBackStory(s, night)).join("\n<br>\n")}`;
}

function bestCatchSection(night: Night): string {
  const b = night.bestCatch;
  const light = night.lights.find((l) => l.key === b?.key);
  if (b === null || light === undefined) {
    return "";
  }
  const old = b.originalFailures === 0 ? `all ${n(b.originalTests)} original tests still pass` : `${n(b.originalFailures)} of ${n(b.originalTests)} original tests fail`;
  return [
    "<h2>Best catch</h2>",
    `<p>Delete this one line at <code>${escapeHtml(night.target?.file ?? "")}:${light.line}</code>:</p>`,
    `<pre>${escapeHtml(b.removed)}</pre>`,
    `<p>Now <code>${escapeHtml(b.call)}</code> says <code>${escapeHtml(b.after)}</code> instead of <code>${escapeHtml(b.before)}</code>, and ${old}. With the crew's test in place, ${n(b.crewTestFailures)} fails.</p>`,
    `<p class="mute">Caught at ${time(light.at, night)}, ${pullRequest(light.pr)}. We repeated it by hand at commit ${escapeHtml(b.commit)}.</p>`,
  ].join("\n");
}

function askRows(lights: Light[], text: (l: Light) => string): string {
  return rail(lights.map((l): [string, string] => [String(l.line), `${swap(l)}<p>${text(l)}</p>`]), "ask");
}

function needsYouSection(night: Night): string {
  const judged = night.lights.filter((l) => l.why === "judged");
  const stopped = night.lights.filter((l) => l.why === "stopped");
  const parts = ['<h2 id="needs-you">Needs you</h2>'];
  if (judged.length + stopped.length === 0) {
    return `${parts[0]}\n<p>Nothing got stuck, so nothing needs you.</p>`;
  }
  if (judged.length > 0) {
    parts.push(
      `<p>For ${judged.length === 1 ? "this one" : `these ${n(judged.length)}`} the Hunter says no test can catch the bug, because the code does the same thing either way. That is an opinion. Please check. The number is the line.</p>`,
      askRows(judged, (l) => sentence(l.reason ?? "No reason recorded")),
    );
  }
  if (stopped.length > 0) {
    parts.push(
      `<h3>${count(stopped.length, "hunt that was", "hunts that were")} stopped</h3>`,
      `<p>Different problem: the hunt broke off before there was an answer. Nobody has looked at ${stopped.length === 1 ? "this one" : "these"} yet.</p>`,
      askRows(stopped, (l) => (l.reason?.includes("requested permission") === true ? "Tirion stopped at a permission prompt on every try." : sentence(l.reason ?? "No reason recorded"))),
    );
  }
  return parts.join("\n");
}

function crossCheckSection(night: Night): string {
  const c = night.crossCheck;
  if (c === null) {
    return "";
  }
  return [
    "<h2>A second opinion from bash</h2>",
    `<p>After the night we asked bash the same questions the new tests ask: ${n(c.confirmed)} confirmed, ${n(c.knownRule)} differ by a known rule, ${n(c.suspicious)} suspicious, ${n(c.notCheckable)} not checkable that way.</p>`,
  ].join("\n");
}

function testsList(night: Night): string {
  const caught = night.lights.filter((l) => l.outcome === "caught").sort((a, b) => Date.parse(a.at ?? "") - Date.parse(b.at ?? ""));
  if (caught.length === 0) {
    return "";
  }
  const rows = caught.map((l) => `<tr><td>${time(l.at, night)}</td><td>line ${l.line}</td><td>${pullRequest(l.pr)}</td></tr>`);
  return `<details><summary>${count(caught.length, "new test", "new tests")}</summary>\n<table>\n${rows.join("\n")}\n</table></details>`;
}

function logTable(night: Night, data: ReportData): string {
  if (data.timeline.length === 0) {
    return "<p>No events were logged.</p>";
  }
  const rows = data.timeline.map(
    (e) => `<tr><td>${time(e.ts, night)}</td><td>${escapeHtml(e.agent)}</td><td>${escapeHtml(e.message)}</td></tr>`,
  );
  return `<details><summary>The full log, ${count(data.timeline.length, "event", "events")}</summary>\n<table>\n${rows.join("\n")}\n</table></details>`;
}

function footer(night: Night): string {
  const log = night.log;
  const notes: string[] = [];
  const later = Date.parse(night.generatedAt) - Date.parse(night.end ?? night.generatedAt);
  if (later > MADE_LATER_MS) {
    const kept = night.firstReportAt === null ? "" : ` The crew wrote its own page at ${time(night.firstReportAt, night)}, and we kept it.`;
    notes.push(`This page was made later, on ${localDate(night.generatedAt, night.timeZone)} at ${time(night.generatedAt, night)}, from the same log.${kept}`);
  }
  const usual = usualDowntime(night);
  if (usual !== undefined) {
    notes.push(`The replay stretches each crash so you can see it. That part is not to scale: a real one was about ${count(usual, "second", "seconds")}.`);
  }
  if (log.ok && log.head !== null) {
    notes.push(`The run log checks out: ${count(log.events, "event", "events")}, head ${escapeHtml(log.head.slice(0, 12))}.`);
  }
  const target = night.target === null || night.demo ? "" : ` ${escapeHtml(night.target.repo)} at ${escapeHtml(night.target.commit.slice(0, 7))}.`;
  notes.push(`Mutant Night, shift of ${localDate(night.end ?? night.generatedAt, night.timeZone)}.${target}`);
  return `<footer>\n${notes.map((t) => `<p>${t}</p>`).join("\n")}\n</footer>`;
}

/** The page. `summary` is the Reporter's own text, passed only when a model wrote it. */
export function renderHtml(data: ReportData, night: Night, summary?: string): string {
  const said = summary === undefined || summary === "" ? "" : `<p class="said">The Reporter adds: ${escapeHtml(summary)}</p>`;
  const body = [
    lead(night, data),
    said,
    wrongSection(night),
    sentBackSection(night),
    bestCatchSection(night),
    needsYouSection(night),
    crossCheckSection(night),
    "<h2>Everything else</h2>",
    testsList(night),
    logTable(night, data),
    footer(night),
  ];
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>Mutant Night: morning report</title>",
    `<style>${CSS}${PANEL_CSS}</style></head><body>`,
    renderPanel(night),
    "<main>",
    body.filter((part) => part !== "").join("\n"),
    "</main>",
    `<script type="application/json" id="night-data">${inlineJson(night)}</script>`,
    `<script>${panelScript()}</script>`,
    "</body></html>",
    "",
  ].join("\n");
}
