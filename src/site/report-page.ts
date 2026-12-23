import type { Night } from "../report/night.ts";
import { PANEL_CSS, panelScript, pen, renderPanel } from "../report/panel.ts";
import { LOOP, SWEEP } from "./guide.ts";

const FILM = "../../docs/site/morning";

const FILM_CSS = `
.film{max-width:1000px;margin:26px auto 0;color:#fff}
.film video{display:block;width:100%;height:auto;aspect-ratio:16/9;border-radius:28px;background:#000}
.film figcaption{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:12px;padding:20px 28px 22px;border-radius:28px;background:#000}
.film .hand{display:flex;align-items:flex-start;gap:14px;margin:0;animation:none;opacity:1}
.film .pen{flex:none;width:62px;height:46px;transform:rotate(-52deg)}.film .sweep{transform:rotate(78deg)}
.film .plain{grid-column:1/-1;margin:0;color:#c9c9ce;font-size:.95rem}.film .plain a,.film b{color:#fff}
@media (max-width:1040px){.film{padding:0 16px}}
@media (max-width:640px){.film figcaption{grid-template-columns:1fr;gap:18px;padding:18px}.film video,.film figcaption{border-radius:18px}}
@media print{.film{display:none}}
`;

/** The two apps with the same night, right under the lights. */
function film(): string {
  return [
    '<figure class="film">',
    `<video id="film" muted loop playsinline controls preload="metadata" poster="${FILM}.jpg" src="${FILM}.mp4" aria-label="The Mac app and the iPhone app play the night back side by side, then the report shows what went wrong"></video>`,
    "<figcaption>",
    `<p class="hand">${pen("loop", 124, 92, LOOP)}<span>This is the real morning: it comes out of the notch by itself when you are back at your Mac.</span></p>`,
    `<p class="hand">${pen("sweep", 124, 70, SWEEP)}<span>Same night on the iPhone. And it says what went wrong, not only the wins.</span></p>`,
    '<p class="plain">17 seconds from our video, no sound. The recordings are the real apps with this real night, the iPhone in a simulator. The room around them is 3D.</p>',
    '<p class="plain"><b>Judges:</b> what went wrong is right below. New here? <a href="../../#judges">The whole project in one minute</a>.</p>',
    "</figcaption>",
    "</figure>",
    '<script>matchMedia("(prefers-reduced-motion: reduce)").matches||document.getElementById("film").play().catch(()=>{})</script>',
  ].join("\n");
}

/** Puts `text` where the page has `from` up to `to`. A page that lost one of them is a mistake, not something to guess about. */
function swap(page: string, from: string, to: string, text: string): string {
  const start = page.indexOf(from);
  const end = page.indexOf(to, start);
  if (start === -1 || end === -1) {
    throw new Error(`the report has no "${from.trim()}" up to "${to.trim()}"`);
  }
  return page.slice(0, start) + text + page.slice(end);
}

/** The published report of a night: the lights as they are drawn today, and the film under them. The words stay as they were. */
export function reportPage(page: string, night: Night): string {
  const styled = swap(page, "\n.night{position:relative", "</style>", PANEL_CSS + FILM_CSS);
  const lit = swap(styled, '<section class="night"', "<main>", `${renderPanel(night)}\n${film()}\n`);
  return swap(lit, '<script>(()=>{"use strict"', "\n</body>", `<script>${panelScript()}</script>`);
}
