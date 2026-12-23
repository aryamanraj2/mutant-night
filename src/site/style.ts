import { spring } from "../report/lights.ts";

/** The app's own spring as a CSS easing, so the page moves like the Mac app. It needs `seconds` to settle. */
export function springEase(response: number, damping: number, seconds: number): string {
  const stops = Array.from({ length: 33 }, (_, i) => Number(spring((i / 32) * seconds, response, damping).toFixed(3)));
  return `linear(${stops.join(",")})`;
}

/** The design language is written down in docs/VIDEO.md. Change it there too. */
export const SITE_CSS = `
:root{color-scheme:dark;--night:#17181b;--text:#f3f4f6;--quiet:#a0a6af;--line:#2d3035;--soft:#24262a;--open:${springEase(0.52, 0.78, 1)};--warm:#ffc470;--ease:cubic-bezier(.23,1,.32,1)}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:72px}
body{margin:0;overflow-x:clip;background:var(--night);color:var(--text);font:19px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
main h2{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI Variable Display","Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:clamp(2.3rem,5.6vw,4.6rem);line-height:1.04;font-weight:680;letter-spacing:-.034em;text-wrap:balance}
main h3{margin:0;font-size:1.3rem;line-height:1.25;font-weight:650;letter-spacing:-.015em}
main p{margin:0;text-wrap:pretty}
main code{font:.88em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
a{color:inherit;text-underline-offset:.2em;text-decoration-thickness:1px}
main :is(a,button,pre):focus-visible,.menu a:focus-visible,#notch:focus-visible{outline:2px solid #4aa3ff;outline-offset:3px;border-radius:6px}
.wide{max-width:1080px;margin:0 auto;padding:0 40px}
.lead{max-width:37em;margin-top:22px!important;font-size:clamp(1.1rem,1.7vw,1.35rem);line-height:1.48;color:var(--quiet)}

.menu{position:fixed;z-index:5;inset:0 0 auto;display:flex;gap:22px;height:32px;padding:0 20px;background:var(--night);font-size:13px;line-height:32px;font-weight:500;transition:background-color .2s,color .2s}
.menu:focus-within{z-index:8}
.menu div{display:flex;gap:22px}.menu .right{margin-left:auto}
.menu a{text-decoration:none}
.menu b{font-weight:700}
#bar-clock{min-width:2.8em;text-align:right;font-variant-numeric:tabular-nums}
.day .menu{background:#f4f5f7;color:#16181c}

.menu a{transition:opacity .16s}
@media (max-width:1560px){.live:not(.small) .menu:not(:focus-within) .tuck{opacity:0;pointer-events:none}}
body .night{z-index:6;max-width:880px}
#notch{position:fixed;z-index:7;top:0;left:50%;width:185px;height:32px;padding:0 12px;display:flex;align-items:center;justify-content:space-between;background:#000;border-radius:0 0 11px 11px;color:#fff;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;text-decoration:none;transform:translateX(-50%);transition:width .28s var(--ease)}
#notch::before,#notch::after{content:"";position:absolute;top:0;width:7px;height:7px;background:radial-gradient(circle at 0 100%,transparent 6.5px,#000 7px)}
#notch::before{right:100%}#notch::after{left:100%;transform:scaleX(-1)}
#ear{display:flex;gap:4px}
#ear i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:inset 0 0 0 1px currentColor;transition:background-color .12s}
#ear .caught{color:#fff}#ear .needs-you{color:#ffab2e}#ear .open{color:#303034}
#notch.down #ear i{background:transparent}
#ear,#count{opacity:0;transition:opacity .15s}
.small #notch{width:321px;transition:width .7s var(--open)}
.small #ear,.small #count{opacity:1;transition:opacity .16s .1s}

.hand{color:var(--warm);font-family:"Bradley Hand","Noteworthy","Segoe Print","Comic Sans MS",cursive;font-weight:700;font-size:1.32rem;line-height:1.22;text-wrap:balance}
.pen{display:block;overflow:visible;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.pen path{stroke-dasharray:1;stroke-dashoffset:1;animation:draw .55s calc(1.7s + var(--i)*.38s) var(--ease) forwards}
.pen .ink{fill:currentColor;stroke:none;opacity:0;animation:show .2s 2.5s forwards}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes show{to{opacity:1}}
.notch-note{display:flex;flex-direction:column;align-items:center;gap:6px;max-width:330px;margin:20px auto 0;text-align:center}
.notch-note .loop{transform:rotate(-52deg) scale(.8)}
.notch-note p{display:flex;flex-direction:column;gap:6px;margin:0}
.notch-note div{display:flex;align-items:flex-end;gap:16px;margin-top:8px}
.hand:is(aside) p{opacity:0;animation:show .3s 1.6s forwards}
.dots-note{display:none}.dots-note p{margin:0}
@media (min-width:641px) and (max-width:1359px){
.notch-note{flex-direction:row;justify-content:center;gap:22px;max-width:none;margin-top:14px;text-align:left}
.notch-note .loop{width:84px;height:62px;transform:rotate(-40deg)}
.notch-note div{margin-top:0}.hero{padding-top:44px}
}
@media (min-width:1360px){
.notch-note,.dots-note{position:absolute;z-index:1;display:flex;width:216px;margin:0}
.notch-note{top:52px;right:calc(50% + 448px);align-items:flex-start;text-align:left}
.notch-note .loop{transform:none;align-self:flex-end}
.dots-note{top:236px;left:calc(50% + 452px);flex-direction:column;gap:4px}
}

.hero{padding:76px 40px 110px;text-align:center}
.hero .lead{margin-inline:auto}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:34px}
.hero .actions{justify-content:center}
.button{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border:0;border-radius:24px;background:var(--soft);color:var(--text);font:inherit;font-size:1rem;font-weight:600;text-decoration:none;cursor:pointer;transition:transform .16s var(--ease),background-color .16s}
.button:active{transform:scale(.97)}
.button.fill{background:#fff;color:#000}
@media (hover:hover){.button:hover{background:#303339}.button.fill:hover{background:#dfe1e5}}

.stage canvas,.plug canvas{display:none}
.step{max-width:1000px;margin:0 auto;padding:44px 40px;text-align:center}
.step .lead{margin-inline:auto}
.step h2{font-size:clamp(2rem,4.8vw,3.9rem)}
.stage.live{height:480vh}
.stage.live .pin{position:sticky;top:0;height:100vh;height:100svh;overflow:hidden}
.stage.live canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.stage.live .step{position:absolute;top:65%;left:0;right:0;padding-block:0;will-change:opacity,transform}

.guide{padding-top:60px;padding-bottom:110px}
.how{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;margin:52px -40px 0;padding:40px 12px 34px;border-radius:34px;background:#000;list-style:none}
.how li{padding:0 28px}
.how li+li{border-left:1px solid #26282c}
.how p{margin-top:8px;color:#b4b9c1;font-size:1rem;line-height:1.42}
.how .hand{display:flex;gap:8px;align-items:flex-end;margin-top:16px;color:var(--warm);font-size:1.12rem;line-height:1.15}
.how .pen{flex:none;width:24px;height:30px}.how .pen path{animation-delay:0s;animation:none;stroke-dashoffset:0}
.picture{display:flex;align-items:center;height:76px;margin-bottom:22px;font-size:1.36rem;font-weight:600;white-space:nowrap}
.picture code{font-size:inherit;line-height:1.35;overflow-wrap:normal}
.picture s{color:#6b7079}.picture b{color:var(--warm);font-weight:700}
.how li:first-child .picture{font-size:1.7rem}.how li:nth-child(3) .picture{font-size:1.02rem}
.row{display:flex;gap:9px}
.row i{width:17px;height:17px;border-radius:50%;background:#303034}
.row .on{background:#fff}.row .new{background:var(--warm);box-shadow:0 0 0 5px rgb(255 196 112/.22)}
.ask{margin-top:84px!important;font-size:clamp(1.5rem,2.6vw,2.1rem)!important;letter-spacing:-.025em!important}
.crew{padding-top:100px;padding-bottom:100px}
.crew dl{margin:56px 0 0}
.crew dl div{display:grid;grid-template-columns:minmax(0,14rem) minmax(0,1fr);gap:24px;align-items:baseline;padding:22px 0;border-top:1px solid var(--line)}
.crew dt{font-size:1.65rem;font-weight:650;letter-spacing:-.02em}
.crew dd{margin:0;color:var(--quiet)}

.plug{padding-top:100px;padding-bottom:130px}
.live .plug canvas{display:block;width:calc(100% + 48px);height:auto;aspect-ratio:46/11.6;margin:34px -24px 20px}
.plug .actions{align-items:center;gap:22px}
body:not(.live) :is(#kill,#copy,#films,.js){display:none}
#plug-status{color:var(--quiet);font-variant-numeric:tabular-nums}
.real{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;margin-top:92px;padding-top:34px;border-top:1px solid var(--line)}
.real p{max-width:40em;color:var(--quiet)}
.real pre{margin:8px 0 0;padding:20px 22px;overflow-x:auto;border-radius:14px;background:#000;font:.84rem/1.75 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:normal}
.real pre code{font:inherit;overflow-wrap:normal}
#copy{justify-self:start}

.morning{--text:#16181c;--quiet:#565d67;--line:#d9dce2;--soft:#e4e6eb;color-scheme:light;position:relative;overflow:clip;border-radius:34px 34px 0 0;background:#f4f5f7;color:var(--text);padding:130px 0 60px}
.morning .button.fill{background:#16181c;color:#fff}
@media (hover:hover){.morning .button:hover{background:#d6d9df}.morning .button.fill:hover{background:#33363c}}
.devices{position:relative;max-width:1240px;margin:70px auto 0;padding:0 40px 40px}
.mac{width:84%}
.mac .screen{padding:1.1%;border-radius:18px 18px 0 0;background:#000}
.devices video{display:block;width:100%;height:auto}
.mac video{aspect-ratio:16/9;border-radius:9px 9px 0 0}
.mac::after{content:"";display:block;height:14px;margin:0 -4.5%;border-radius:2px 2px 14px 14px;background:#b9bdc5}
.phone{position:absolute;right:40px;bottom:0;width:21%;padding:.75%;border-radius:15% / 7%;background:#000;box-shadow:0 0 0 2px #b9bdc5}
.phone video{aspect-ratio:590/1282;border-radius:13% / 6%}
.under{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:20px;margin-top:34px;color:var(--quiet);font-size:.95rem}
.under p{max-width:44em}
.block{padding-top:150px}
.plate{margin-top:52px;padding:40px 44px;border-radius:34px;background:#000;color:#fff}
.plate canvas{display:none}.live .plate canvas{display:block;width:calc(100% + 48px);height:auto;aspect-ratio:46/11.6;margin:0 -24px}
.plate p{margin-top:26px;font-size:clamp(1.5rem,3.6vw,2.5rem);line-height:1.15;font-weight:650;letter-spacing:-.022em;font-variant-numeric:tabular-nums}
.left{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:40px;margin:46px 0 0;padding:0;list-style:none}
.left p{margin-top:8px;color:var(--quiet);font-size:1rem}
.judges{margin:26px 0 0;padding:0;list-style:none}
.judges li{display:grid;grid-template-columns:minmax(0,19rem) minmax(0,1fr);gap:8px 40px;padding:24px 0;border-top:1px solid var(--line)}
.judges li:last-child{border-bottom:1px solid var(--line)}
.judges p{color:var(--quiet)}
.judges nav{display:flex;flex-wrap:wrap;gap:8px 24px;margin-top:12px;font-weight:600;font-size:1rem}
footer.wide{padding-top:72px;color:var(--quiet);font-size:.9rem}
footer p{max-width:46em!important}

@media (max-width:1000px){.how{grid-template-columns:repeat(2,minmax(0,1fr));gap:40px 0}.how li:nth-child(3){border-left:0}}
@media (max-width:900px){.menu .more{display:none}.left{grid-template-columns:minmax(0,1fr);gap:26px}.mac{width:100%}.phone{position:static;width:min(270px,64%);margin:44px auto 0;padding:7px;border-radius:42px}.phone video{border-radius:35px}.crew dl div,.judges li{grid-template-columns:minmax(0,1fr);gap:6px}}
@media (max-width:640px){
body{font-size:17px}.wide,.devices{padding-inline:20px}
.menu{height:52px;padding:0 26px;line-height:56px;font-size:15px;font-weight:600}.menu .app{display:none}.menu .right{order:2}
#bar-clock{order:-1;text-align:left}
.live .plug canvas{width:calc(100% + 40px);margin-inline:-20px}
#notch,.small #notch{top:9px;height:35px;border-radius:18px;padding:0 14px}
#notch{width:122px}.small #notch{width:172px}
#notch::before,#notch::after{display:none}
#ear i:nth-child(-n+2){display:none}
.night .bar{height:80px;align-items:flex-end}
.hero{padding:44px 20px 90px}.step{padding-inline:20px}
.stage.live .step{top:61%}
.live .plug canvas,.live .plate canvas{aspect-ratio:1/1}
.guide{padding-top:30px;padding-bottom:70px}.how{grid-template-columns:minmax(0,1fr);gap:26px;margin:36px 0 0;padding:28px 0;border-radius:28px}.how li{padding:0 24px}.how li+li{border-left:0;border-top:1px solid #26282c;padding-top:26px}.picture{height:auto;min-height:44px;margin-bottom:12px}.ask{margin-top:60px!important}.notch-note{padding:0 20px}.notch-note p,.notch-note div{flex-direction:column-reverse}.notch-note div{flex-direction:row-reverse}
.crew,.plug{padding-block:80px}.morning{padding-top:84px}.block{padding-top:100px}.plate{padding:22px;border-radius:28px}
}
@media (prefers-reduced-motion:reduce){.pen path{animation:none!important;stroke-dashoffset:0!important}.pen .ink,.hand p{animation:none!important;opacity:1!important}#notch,.small #notch{transition:none}.button:active{transform:none}}
@media print{.menu,#notch,.stage canvas{display:none!important}}
`;
