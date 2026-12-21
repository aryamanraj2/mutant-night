import type { ReportData, ReportMutant } from "./data.ts";

const CSS = `
:root{color-scheme:light dark;--bg:#fafaf7;--fg:#1c1c1a;--mute:#6b6b66;--card:#fff;--line:#e3e3dc;--good:#1a7f45;--bad:#b3261e;--warn:#9a6700}
@media (prefers-color-scheme:dark){:root{--bg:#121413;--fg:#ececE6;--mute:#9a9a92;--card:#1b1d1c;--line:#2f322f;--good:#4cc27f;--bad:#ff7b72;--warn:#e3b341}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.5rem;line-height:1.3;margin:0 0 8px}
h2{font-size:1.05rem;margin:28px 0 8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:8px 0}
.mute{color:var(--mute);font-size:.9rem}
.score{font-size:1.8rem;font-weight:700}
.counts{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
.counts div{flex:1 1 110px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.counts b{display:block;font-size:1.4rem}
.good{color:var(--good)}.bad{color:var(--bad)}.warn{color:var(--warn)}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:.88rem}
td{padding:3px 6px 3px 0;vertical-align:top;border-bottom:1px solid var(--line)}
td:last-child{overflow-wrap:anywhere}
a{color:inherit}
footer{margin-top:32px}
`;

const GITHUB_PREFIX = "https://github.com/";

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${value.toFixed(1)}%`;
}

function hhmm(ts: string): string {
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? ts : date.toISOString().slice(11, 16);
}

function where(m: ReportMutant): string {
  return `<code>${escapeHtml(m.file)}:${m.line}</code> ${escapeHtml(m.mutatorName)} → <code>${escapeHtml(m.replacement)}</code>`;
}

function link(url: string): string {
  const text = escapeHtml(url);
  return url.startsWith(GITHUB_PREFIX) ? `<a href="${text}">${text}</a>` : text;
}

function headline(data: ReportData, summary: string | undefined): string {
  const sentence =
    data.scariest === null ? "No mutant survived the test suite, so there is nothing to report." : data.scariest.sentence;
  const target = data.target === null ? "" : `${data.target.repo} @ ${data.target.commit.slice(0, 10)}`;
  const lead = summary === undefined || summary === "" ? "" : `\n<div class="card">${escapeHtml(summary)}</div>`;
  return `<h1>${escapeHtml(sentence)}</h1>\n<p class="mute">${escapeHtml(target)}</p>${lead}`;
}

function scoreSection(data: ReportData): string {
  const { before, after } = data.score;
  return `<h2>Mutation score</h2>\n<p class="score">${percent(before)} → <span class="good">${percent(after)}</span></p>`;
}

function countsSection(data: ReportData): string {
  const c = data.counts;
  const survived = c.survived + c.hunting + c.auditing + c.accepted + c.rejected + c.stuck;
  const open = c.survived + c.hunting + c.auditing;
  const cells: Array<[string, number]> = [
    ["survived", survived],
    ["killed by new tests", c.accepted],
    ["stuck", c.stuck],
    ["rejected", c.rejected],
    ["still open", open],
  ];
  const html = cells.map(([label, n]) => `<div><b>${n}</b>${label}</div>`).join("");
  return `<div class="counts">${html}</div>`;
}

function insomniaSection(data: ReportData): string {
  const n = data.night;
  const ended = n.ended === null ? "" : ` The night ended with <code>${escapeHtml(n.ended)}</code>.`;
  return [
    "<h2>Insomnia</h2>",
    `<div class="card">Insomnia killed the crew ${n.chaosKills} times. Steps repeated after restarts: ${n.repeatedSteps}.`,
    `<div class="mute">Restarts: ${n.restarts}. Resumes: ${n.resumes}. Orphaned Tirions killed: ${n.orphansKilled}.${ended}</div></div>`,
  ].join("\n");
}

function needsYouSection(data: ReportData): string {
  const items = data.needsYou.map(
    (m) => `<div class="card">${where(m)}<div class="warn">${escapeHtml(m.reason ?? "no reason recorded")}</div></div>`,
  );
  return `<h2>Needs you</h2>\n${items.length > 0 ? items.join("\n") : "<p>Nothing stuck. Nothing needs you.</p>"}`;
}

function rejectionsSection(data: ReportData): string {
  const items = data.rejections.map(
    (r) =>
      `<div class="card"><code>${escapeHtml(r.short)}</code> refused at gate ${r.gate} (${hhmm(r.at)}) <div class="bad">${escapeHtml(r.reason)}</div></div>`,
  );
  return `<h2>Auditor rejections</h2>\n${items.length > 0 ? items.join("\n") : "<p>The Auditor refused nothing.</p>"}`;
}

function acceptedSection(data: ReportData): string {
  const items = data.accepted.map((m) => {
    const pr = m.prUrl === null ? "no PR" : link(m.prUrl);
    const at = m.at === null ? "" : ` <span class="mute">${hhmm(m.at)}</span>`;
    return `<div class="card">${where(m)}${at}<div>${pr}</div></div>`;
  });
  return `<h2>Accepted</h2>\n${items.length > 0 ? items.join("\n") : "<p>No new test was accepted.</p>"}`;
}

function timelineSection(data: ReportData): string {
  if (data.timeline.length === 0) {
    return "<h2>The night</h2>\n<p>No events were logged.</p>";
  }
  const rows = data.timeline.map(
    (e) => `<tr><td>${hhmm(e.ts)}</td><td>${escapeHtml(e.agent)}</td><td>${escapeHtml(e.message)}</td></tr>`,
  );
  return `<h2>The night (UTC)</h2>\n<table>\n${rows.join("\n")}\n</table>`;
}

function footer(data: ReportData): string {
  const log = data.log;
  const check =
    log.ok && log.head !== null
      ? `Run log verified: ${log.events} events, head ${escapeHtml(log.head.slice(0, 12))}`
      : `Run log NOT verified: ${escapeHtml(log.error ?? "unknown error")}`;
  return `<footer class="mute"><p class="${log.ok ? "good" : "bad"}">${check}</p>\n<p>Generated ${escapeHtml(data.generatedAt)}</p></footer>`;
}

/** The page. The optional summary (the Reporter's own words) goes under the headline. */
export function renderHtml(data: ReportData, summary?: string): string {
  const body = [
    headline(data, summary),
    scoreSection(data),
    countsSection(data),
    insomniaSection(data),
    needsYouSection(data),
    rejectionsSection(data),
    acceptedSection(data),
    timelineSection(data),
    footer(data),
  ];
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>Mutant Night: morning report</title>",
    `<style>${CSS}</style></head><body><main>`,
    body.join("\n"),
    "</main></body></html>",
    "",
  ].join("\n");
}
