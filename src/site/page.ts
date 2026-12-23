import { escapeHtml } from "../report/escape.ts";
import type { Night } from "../report/night.ts";
import { inlineJson, PANEL_CSS, panelScript, renderPanel } from "../report/panel.ts";

const SITE_URL = "https://aryamanraj2.github.io/mutant-night/";
const IMAGE_URL = `${SITE_URL}docs/images/notch-finished.png`;
const REPO_URL = "https://github.com/aryamanraj2/mutant-night";
const DESCRIPTION =
  "Mutant Night is a crew of AI agents that works while you sleep. It plants small bugs in your code, finds the ones your tests miss, and has Tirion write a test that catches each one.";

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--fg:#16181c;--mute:#5a616b;--line:#dcdfe5;--amber:#8a5200;--code:#e9ebef}
@media (prefers-color-scheme:dark){:root{--bg:#17181b;--fg:#e9eaec;--mute:#a0a6af;--line:#2d3035;--amber:#ffb340;--code:#24262a}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;overflow-x:clip;background:var(--bg);color:var(--fg);font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 24px 72px}
main h2{margin:64px 0 14px;font-size:1.45rem;line-height:1.2;font-weight:650;letter-spacing:-.015em}
main section:first-child h2{margin-top:40px;font-size:clamp(1.6rem,5vw,2.1rem);letter-spacing:-.02em}
main p{margin:0 0 12px;text-wrap:pretty}
main a{color:inherit;text-underline-offset:.18em;text-decoration-thickness:1px}
main a:focus-visible,main pre:focus-visible{outline:2px solid #2f7de1;outline-offset:3px;border-radius:3px}
main code{padding:.1em .3em;border-radius:4px;background:var(--code);font:.86em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.lead{font-size:1.2rem;line-height:1.5}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin:22px 0 0;padding:0;list-style:none}
main a.button{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border:1px solid var(--line);border-radius:22px;font-weight:600;text-decoration:none}
main a.button:hover{background:var(--code)}
main a.button.fill{border-color:var(--fg);background:var(--fg);color:var(--bg)}
main a.button.fill:hover{opacity:.88}
.rail{display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);column-gap:24px;margin:0;border-top:1px solid var(--line)}
.rail dt,.rail dd{margin:0;padding:14px 0;border-bottom:1px solid var(--line)}
.rail dt{font-variant-numeric:tabular-nums;font-weight:650}
.rail p:last-child{margin:0}
.big dt{font-size:2.6rem;line-height:1.1;letter-spacing:-.025em}
.big dd{align-self:center}
.roles{grid-template-columns:minmax(0,7rem) minmax(0,1fr)}
.note{margin-top:14px;color:var(--mute)}
main pre{margin:0 0 14px;padding:14px 16px;overflow-x:auto;white-space:pre;border-radius:8px;background:var(--code);font:.84rem/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
main pre code{padding:0;background:none;font:inherit;overflow-wrap:normal}
.links{margin:0;padding:0;list-style:none;border-top:1px solid var(--line)}
.links li{padding:12px 0;border-bottom:1px solid var(--line)}
footer{margin-top:64px;padding-top:18px;border-top:1px solid var(--line);color:var(--mute);font-size:.9rem}
footer p{margin:0}
@media (max-width:640px){main{padding:16px 16px 56px}main h2{margin-top:48px}.big dt{font-size:2rem}.big{column-gap:16px}.roles{grid-template-columns:minmax(0,5.6rem) minmax(0,1fr)}.lead{font-size:1.1rem}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;

function n(value: number): string {
  return value.toLocaleString("en-GB");
}

function rows(items: Array<[string, string]>, kind: string): string {
  const cells = items.map(([left, right]) => `<dt>${left}</dt><dd>${right}</dd>`);
  return `<dl class="rail ${kind}">\n${cells.join("\n")}\n</dl>`;
}

function section(title: string, ...parts: string[]): string {
  return `<section>\n<h2>${title}</h2>\n${parts.join("\n")}\n</section>`;
}

function button(label: string, href: string, fill = false): string {
  return `<li><a class="button${fill ? " fill" : ""}" href="${escapeHtml(href)}">${label}</a></li>`;
}

function intro(): string {
  return section(
    "Your tests pass. These bugs got through anyway.",
    `<p class="lead">Mutant Night is a crew of AI agents that works while you sleep. It plants small bugs in your code, finds the ones your tests miss, and has Tirion write a test that catches each one. Nothing is merged until SonarQube passes it.</p>`,
    `<ul class="actions">`,
    button("Read the morning report", "runs/night2/morning-report-lights.html", true),
    button("Code on GitHub", REPO_URL),
    button("SonarQube", "https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night"),
    "</ul>",
  );
}

/** Only says what the night proves: every crash has a way back, and no test was accepted twice. */
function crashNote(night: Night): string {
  const back = night.crashes.length > 0 && night.crashes.every((c) => c.backAt !== null);
  const once = night.acceptedTwice === 0;
  if (back && once) {
    return " It came back every time, and no test was accepted twice.";
  }
  if (back) {
    return " It came back every time.";
  }
  return once ? " No test was accepted twice." : "";
}

function numbers(night: Night): string {
  const c = night.counts;
  const file = night.target === null ? "the code" : `<code>${escapeHtml(night.target.file)}</code>`;
  return section(
    "One night, nobody watching",
    rows(
      [
        [n(c.planted), `<p>small bugs planted in ${file}, one at a time.</p>`],
        [n(c.lights), "<p>got past the old tests.</p>"],
        [n(c.caught), "<p>are caught now. Each has its own test, merged after SonarQube passed it.</p>"],
        [n(night.crashes.length), `<p>times a script killed the whole crew.${crashNote(night)}</p>`],
        [
          n(c.open + c.needsYou),
          `<p>are left: ${n(c.needsYou)} need a person, ${n(c.open)} are still open. The night ran out first.</p>`,
        ],
      ],
      "big",
    ),
  );
}

function crew(): string {
  return section(
    "Who does what",
    rows(
      [
        ["Saboteur", "<p>Plants the bugs with StrykerJS and queues the ones no test noticed.</p>"],
        ["Hunter", "<p>Runs Tirion without a window. Tirion writes one test for one bug and proves it.</p>"],
        ["Auditor", "<p>Not a model. Six fixed checks, and the last one is the SonarQube quality gate on a real pull request.</p>"],
        ["Coach", "<p>Reads a rejected test and gives the Hunter a tip for the next try.</p>"],
        ["Insomnia", "<p>Kills the crew at random, all night, to prove that it gets up again.</p>"],
      ],
      "roles",
    ),
    '<p class="note">The crew runs on Omega. Every step is saved before the next one starts.</p>',
  );
}

const PLUG_COMMANDS = [
  "git clone https://github.com/aryamanraj2/mutant-night && cd mutant-night && npm ci",
  "export NIGHT_RUNS_DIR=/tmp/mutant-night-plug",
  "FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20",
];

function plug(): string {
  return section(
    "Pull the plug yourself",
    "<p>No keys, no accounts. The practice crew hunts made-up bugs. Close the terminal in the middle of a job, open a new one, and run the last two lines again.</p>",
    `<pre tabindex="0"><code>${escapeHtml(PLUG_COMMANDS.join("\n"))}</code></pre>`,
  );
}

const PROOF: Array<[string, string]> = [
  ["The night's log", `${REPO_URL}/blob/main/runs/night2/night-shift.log`],
  ["The merged pull requests", "https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged"],
  ["Are the new tests right? We asked bash", `${REPO_URL}#cross-examining-the-tests`],
  ["How to run it on your own code", `${REPO_URL}#run-it`],
];

function proof(): string {
  const items = PROOF.map(([label, href]) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`);
  return section("Check our work", `<ul class="links">\n${items.join("\n")}\n</ul>`);
}

function head(): string {
  const description = escapeHtml(DESCRIPTION);
  return [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>Mutant Night</title>",
    `<meta name="description" content="${description}">`,
    '<meta property="og:title" content="Mutant Night">',
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${SITE_URL}">`,
    `<meta property="og:image" content="${IMAGE_URL}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<style>${CSS}${PANEL_CSS}</style>`,
  ].join("\n");
}

/** The whole project page: the night's lights first, then the story in six parts. All numbers come from `night`. */
export function renderSite(night: Night): string {
  return [
    "<!doctype html>",
    `<html lang="en"><head>\n${head()}\n</head><body>`,
    renderPanel(night),
    "<main>",
    intro(),
    numbers(night),
    crew(),
    plug(),
    proof(),
    "<footer><p>Built for the Night Shift hackathon by WeMakeDevs, Sonar and Future AGI.</p></footer>",
    "</main>",
    `<script type="application/json" id="night-data">${inlineJson(night)}</script>`,
    `<script>${panelScript()}</script>`,
    "</body></html>",
    "",
  ].join("\n");
}
