import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { escapeHtml } from "./escape.ts";
import { clockText, crashesBy, gridFor, makeReel, playAt, spotOf } from "./lights.ts";
import type { Light, Night } from "./night.ts";

const HOUR_MS = 3_600_000;
const QUARTER_MS = 900_000;
const MAX_LABELS = 7;
const GITHUB = "https://github.com/";

export const PANEL_CSS = `
.night{position:relative;max-width:1000px;margin:0 auto;padding:0 40px 26px;color:#fff;isolation:isolate}
.shell{position:absolute;z-index:-1;top:0;left:50%;width:100%;height:100%;transform:translateX(-50%);background:#000;border-radius:0 0 34px 34px}
.shell::before,.shell::after{content:"";position:absolute;top:0;width:14px;height:14px;background:radial-gradient(circle at 0 100%,transparent 13.5px,#000 14px)}
@media (max-width:1040px){.shell::before,.shell::after{display:none}}
.shell::before{right:100%}.shell::after{left:100%;transform:scaleX(-1)}
.night p{margin:0}.night code{padding:0;background:none;color:inherit}
.bar{display:flex;justify-content:space-between;align-items:center;height:32px;font-size:.9rem;font-weight:600;font-variant-numeric:tabular-nums;color:#a5a5ab}
.bar b{color:#fff;font-weight:600}
.field{display:block;width:100%;height:auto;margin:20px 0 22px;overflow:visible;touch-action:pan-y;outline:none}
.dot{cursor:default;outline:none}a.dot{cursor:pointer}
.dot circle{stroke-width:.09}.night:not(.live) circle{stroke-opacity:0}
.dot:focus-visible circle{stroke:#4aa3ff!important;stroke-opacity:1!important;stroke-width:.16!important}
.caught{fill:#fff}.needs-you{fill:#ffab2e}.open{fill:#303034}
.headline{display:grid;min-height:1.2em;font-size:clamp(1.55rem,4.6vw,2.5rem);line-height:1.15;font-weight:650;letter-spacing:-.022em;font-variant-numeric:tabular-nums}
.headline>*{grid-area:1/1;margin:0;font:inherit;letter-spacing:inherit}
.headline.playing h1{opacity:0}
.headline h1{font-variant-numeric:normal}.live .headline h1{transition:opacity .5s}
.track{position:relative;height:50px;margin-top:14px}
.track input{position:absolute;inset:0 0 auto;width:100%;height:30px;margin:0;background:none;appearance:none;-webkit-appearance:none;cursor:pointer}
.track input::-webkit-slider-runnable-track{height:2px;background:#48484d}
.track input::-moz-range-track{height:2px;background:#48484d}
.track input::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-7px;border-radius:50%;background:#fff;border:0}
.track input::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:0}
.track input:focus-visible{outline:2px solid #4aa3ff;outline-offset:2px;border-radius:6px}
.mark,.hour{position:absolute;left:calc(8px + (100% - 16px)*var(--at));transform:translateX(-50%);pointer-events:none}
.mark{top:10px;width:1px;height:10px;background:#8e8e93}
.hour{top:30px;font-size:.78rem;color:#98989f;font-variant-numeric:tabular-nums}
.hour:first-of-type{transform:none;left:0}.hour:last-of-type{transform:translateX(-100%);left:100%}
.tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.tools button{min-height:36px;padding:0 14px;border:0;border-radius:18px;background:#1c1c1f;color:#e8e8ea;font:inherit;font-size:.9rem;font-weight:550;font-variant-numeric:tabular-nums;cursor:pointer}
.tools button:hover{background:#2a2a2e}
.tools button:focus-visible{outline:2px solid #4aa3ff;outline-offset:2px}
.tools button[aria-pressed=true]{background:#fff;color:#000}
.tools i{display:inline-block;width:9px;height:9px;margin-right:8px;border-radius:50%;background:#fff}
.tools button[aria-pressed=true] i{box-shadow:0 0 0 1px #0004}
.tools i.needs-you{background:#ffab2e}.tools i.open{background:#5c5c62}
#replay{min-width:84px}
.night:not(.live) .track,.night:not(.live) .tools button{pointer-events:none}
.night:not(.live) #replay,.night:not(.live) .track{display:none}
.readout{min-height:4.4em;margin-top:16px;font-size:.95rem;line-height:1.45;color:#c9c9ce}
.readout a{color:#fff}
.change{overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;margin-top:4px!important;font:.86rem/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.change del{color:#8e8e93}.change ins{color:#fff;text-decoration:none}
.hand{color:var(--warm,#ffc470);font-family:"Bradley Hand","Noteworthy","Segoe Print","Comic Sans MS",cursive;font-weight:700;font-size:1.32rem;line-height:1.22;text-wrap:balance}
.pen{display:block;overflow:visible;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.pen path{opacity:0;stroke-dasharray:1;stroke-dashoffset:1;animation:draw .55s calc(1.7s + var(--i)*.38s) var(--ease,ease-out) forwards}
.pen .ink{fill:currentColor;stroke:none;opacity:0;animation:show .2s 2.5s forwards}
@keyframes draw{from{opacity:1}to{opacity:1;stroke-dashoffset:0}}
@keyframes show{to{opacity:1}}
.ring{fill:none;stroke:#ffc470;stroke-width:.16;opacity:0;pointer-events:none}.example .ring{opacity:1}
.tip{display:none}.example .tip{display:inline-flex;align-items:center;gap:8px;margin-left:8px;vertical-align:middle}
.tip .pen{flex:none}.tip .pen path{animation-delay:calc(.25s + var(--i)*.4s)}
@media (max-width:860px){.example .tip{display:flex;flex-direction:row-reverse;gap:0;margin:2px 0 0}.tip .pen{transform:rotate(90deg) scale(.62)}}
@media (max-width:640px){.hour{font-size:.7rem}.night{padding:0 16px 20px}.shell{border-radius:0 0 28px 28px}.field{margin:14px 0 18px}.tools button{padding:0 12px}}
@media (prefers-contrast:more){.open{fill:#6e6e75}}
@media (prefers-reduced-motion:reduce){.pen path{animation:none!important;opacity:1!important;stroke-dashoffset:0!important}.pen .ink,.hand p{animation:none!important;opacity:1!important}}
@media print{.track,#replay,.tip,.ring{display:none!important}}
`;

/** A pen drawing. Every line is drawn once, in the order given. */
export function pen(name: string, w: number, h: number, lines: string[], more = ""): string {
  const paths = lines.map((d, i) => `<path pathLength="1" style="--i:${i}" d="${d}"/>`).join("");
  return `<svg class="pen ${name}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${paths}${more}</svg>`;
}

const TO_THE_LINK = ["M70 8C52 30 30 32 8 20", "M22 10L7 19L19 32"];

function dot(light: Light, index: number, rows: number): string {
  const { x, y } = spotOf(index, rows);
  const to = light.change === "" ? "nothing" : light.change;
  const title = escapeHtml(light.source === null ? light.text : `${light.text} ${light.source} became ${to}`);
  const body = `<circle cx="${x}" cy="${y}" r=".31"/><title>${title}</title>`;
  if (light.pr?.startsWith(GITHUB) !== true) {
    return `<g class="dot ${light.outcome}" role="img">${body}</g>`;
  }
  return `<a class="dot ${light.outcome}" href="${escapeHtml(light.pr)}" target="_blank" rel="noopener" tabindex="-1">${body}</a>`;
}

/** Full hours, or quarters in a short run. Too many would run into each other, so only every nth is named. */
function hourMarks(startMs: number, endMs: number): number[] {
  const step = endMs - startMs < 2 * HOUR_MS ? QUARTER_MS : HOUR_MS;
  const between: number[] = [];
  // Half-hour time zones: look for the full hour on the wall, not in UTC.
  for (let at = Math.ceil(startMs / QUARTER_MS) * QUARTER_MS; at < endMs; at += QUARTER_MS) {
    between.push(at);
  }
  return between.filter((at) => at - startMs > step / 3 && endMs - at > step / 3);
}

function timeline(night: Night): string {
  const reel = makeReel(night);
  const share = (play: number): string => (play / Math.max(reel.duration, 0.001)).toFixed(4);
  const name = (ms: number): string => clockText(ms, night.timeZone);
  const long = reel.endMs - reel.startMs >= 2 * HOUR_MS;
  const full = hourMarks(reel.startMs, reel.endMs).filter((at) => !long || name(at).endsWith(":00"));
  const every = Math.ceil(full.length / MAX_LABELS);
  const hours = [reel.startMs, ...full.filter((_, i) => i % every === 0), reel.endMs];
  return [
    '<div class="track" id="track">',
    ...reel.pauses.map((p) => `<i class="mark" style="--at:${share((p.from + p.to) / 2)}"></i>`),
    `<input type="range" id="slider" min="0" max="${reel.duration}" step="any" value="${reel.duration}" aria-label="Time of the night">`,
    ...hours.map((at) => `<span class="hour" style="--at:${share(playAt(reel, at))}">${name(at)}</span>`),
    "</div>",
  ].join("\n");
}

function filters(night: Night): string {
  const c = night.counts;
  const all: Array<[string, string]> = [
    ["caught", `${c.caught} caught`],
    ["needs-you", c.needsYou === 1 ? "1 needs you" : `${c.needsYou} need you`],
    ["open", `${c.open} still open`],
  ];
  return all
    .map(([id, text]) => `<button type="button" data-show="${id}" aria-pressed="false"><i class="${id}"></i>${text}</button>`)
    .join("\n");
}

/** A file of this folder as plain browser code: no types, no imports, no exports. */
export function browserSource(name: string): string {
  const source = readFileSync(new URL(name, import.meta.url), "utf8");
  return stripTypeScriptTypes(source)
    .replace(/^import\s[^;]*;$/gm, "")
    .replace(/^export /gm, "");
}

/** lights.ts and panel-client.ts as one plain script. */
export function panelScript(): string {
  return `(()=>{"use strict";\n${browserSource("./lights.ts")}\n${browserSource("./panel-client.ts")}\nstartPanel(document,window);})();`;
}

/** JSON that is safe inside a script element, whatever the mutants contain. */
export function inlineJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", String.raw`\u003c`);
}

/** The lights. Finished and readable as it stands; the script only adds the replay. */
export function renderPanel(night: Night): string {
  const c = night.counts;
  const { rows, columns } = gridFor(c.lights);
  const reel = makeReel(night);
  const { killed, back } = crashesBy(reel, reel.duration);
  const label = `${c.lights} lights, one per bug: ${c.caught} caught, ${c.needsYou} need you, ${c.open} still open. Arrow keys move between them.`;
  const target = night.target === null ? "the code" : `<code>${escapeHtml(night.target.file)}</code>`;
  return [
    `<section class="night" id="night" aria-label="The night in lights">`,
    '<div class="shell" id="shell"></div>',
    '<div class="bar" id="bar">',
    `<p><b id="clock">${clockText(reel.endMs, night.timeZone)}</b>${night.demo ? " Practice crew, made-up bugs" : ""}</p>`,
    `<p id="crashes">${killed === 0 ? "" : `Killed ${killed}×, back ${back}×`}</p>`,
    "</div>",
    `<svg class="field" id="field" viewBox="0 0 ${columns} ${rows}" role="group" aria-label="${label}">`,
    ...night.lights.map((l, i) => dot(l, i, rows)),
    '<circle class="ring" id="ring" r=".8"/>',
    "</svg>",
    `<div class="headline" id="headline"><h1>${escapeHtml(night.lastLine)}</h1><p id="caption" aria-hidden="true"></p></div>`,
    timeline(night),
    `<div class="tools" id="tools"><button type="button" id="replay">Replay</button>`,
    filters(night),
    "</div>",
    `<div class="readout" id="readout"><p>Each light is a small bug planted in ${target} that the old tests did not notice, in file order. White is caught, amber needs you, dark is still open. Pick one.</p></div>`,
    `<span class="hand tip" id="tip">${pen("to-link", 76, 38, TO_THE_LINK)}<span>click here: a real test by the crew</span></span>`,
    "</section>",
  ].join("\n");
}
