# Task 41: The project page

Context: Judges and visitors should see Mutant Night in the browser with one click. GitHub Pages will serve this repo's `main` branch from its root, so the page is one file, `index.html`, next to the README. It reuses the lights panel of the morning report (`src/report/panel.ts`) and reads every number from `runs/night2/night.json`, so the page and the report cannot disagree.

Build:
1. `src/site/page.ts`: `export function renderSite(night: Night): string`. Pure, returns the whole HTML document.
   - Reuse, do not copy: `renderPanel`, `PANEL_CSS`, `panelScript`, `inlineJson` from `../report/panel.ts`, `escapeHtml` from `../report/escape.ts`, the type `Night` from `../report/night.ts`. The panel comes first in the body, at the very top edge, and needs `<script type="application/json" id="night-data">` with `inlineJson(night)` and `<script>` with `panelScript()` at the end of the body, exactly as `renderHtml` in `src/report/html.ts` does it.
   - Head: title `Mutant Night`, viewport, a meta description, and `og:title`, `og:description`, `og:url` (`https://aryamanraj2.github.io/mutant-night/`), `og:image` (`https://aryamanraj2.github.io/mutant-night/docs/images/notch-finished.png`), `twitter:card` = `summary_large_image`.
   - Below the panel, in this order, with exactly this copy. Text in {braces} is a value from `night`, formatted with `toLocaleString("en-GB")`:
     1. Intro. Heading: `Your tests pass. These bugs got through anyway.` Text: `Mutant Night is a crew of AI agents that works while you sleep. It plants small bugs in your code, finds the ones your tests miss, and has Tirion write a test that catches each one. Nothing is merged until SonarQube passes it.` Three links that look like buttons, the first one filled: `Read the morning report` (`runs/night2/morning-report-lights.html`), `Code on GitHub` (`https://github.com/aryamanraj2/mutant-night`), `SonarQube` (`https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night`).
     2. `One night, nobody watching`. Large numbers, each with one line: {counts.planted} `small bugs planted in` the target file, one at a time. {counts.lights} `got past the old tests.` {counts.caught} `are caught now. Each has its own test, merged after SonarQube passed it.` {crashes.length} `times a script killed the whole crew. It came back every time, and no test was accepted twice.` {counts.open + counts.needsYou} `are left: {counts.needsYou} need a person, {counts.open} are still open. The night ran out first.` Say `It came back every time` only when every crash has a `backAt`, and `no test was accepted twice` only when `acceptedTwice` is 0; otherwise leave that part out.
     3. `Who does what`. Five rows, name and one sentence: `Saboteur` `Plants the bugs with StrykerJS and queues the ones no test noticed.` `Hunter` `Runs Tirion without a window. Tirion writes one test for one bug and proves it.` `Auditor` `Not a model. Six fixed checks, and the last one is the SonarQube quality gate on a real pull request.` `Coach` `Reads a rejected test and gives the Hunter a tip for the next try.` `Insomnia` `Kills the crew at random, all night, to prove that it gets up again.` Under it one line: `The crew runs on Omega. Every step is saved before the next one starts.`
     4. `Pull the plug yourself`. Text: `No keys, no accounts. The practice crew hunts made-up bugs. Close the terminal in the middle of a job, open a new one, and run the last two lines again.` Then this code block:
        ```
        git clone https://github.com/aryamanraj2/mutant-night && cd mutant-night && npm ci
        export NIGHT_RUNS_DIR=/tmp/mutant-night-plug
        FAKE_STEP_MS=1000 WATCHDOG_RESTART_MS=5000 node bin/watchdog.ts --seed-fake 20
        ```
     5. `Check our work`. A list of links: `The night's log` (`https://github.com/aryamanraj2/mutant-night/blob/main/runs/night2/night-shift.log`), `The merged pull requests` (`https://github.com/aryamanraj2/picomatch/pulls?q=is%3Apr+is%3Amerged`), `Are the new tests right? We asked bash` (`https://github.com/aryamanraj2/mutant-night#cross-examining-the-tests`), `How to run it on your own code` (`https://github.com/aryamanraj2/mutant-night#run-it`).
     6. Footer: `Built for the Night Shift hackathon by WeMakeDevs, Sonar and Future AGI.`
   - Look: calm and precise, like the report. System font, generous space, one column of about 760 px under the panel, large tabular numbers. Light and dark mode with the same colours as `CSS` in `src/report/html.ts`. No web fonts, no libraries, no images in the page, no gradients, no shadows, no emoji, no cards with borders around everything. No request to any other host when the page loads.
   - Works at 390 px wide without sideways scrolling, with a keyboard (visible focus), without JavaScript, and with Reduce Motion. The code block may scroll inside itself.
   - The panel already contains the page's only `h1`. Use `h2` for the headings.
2. `bin/site.ts`: reads `runs/night2/night.json`, writes `index.html`, both found from the file's own location (`import.meta.url`), never from arguments or settings. Prints the path it wrote. Export `buildSite(): string` that returns the HTML, and write only when the file is the entry point, as the other commands in `bin/` do.
3. `test/site.test.ts`:
   - The numbers come from the night: change a count in a copy of the fixture and the page changes with it. Use `test/fixtures/night.ts`.
   - `It came back every time` and `no test was accepted twice` disappear when they are not true.
   - A target file name with `<` is escaped.
   - No `src=`, `<link` or `@import` that loads from another host.
   - The committed `index.html` equals `buildSite()`; the failure message says to run `node bin/site.ts`.
4. Run `node bin/site.ts` so that `index.html` exists.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Never import or install anything from @omega/*. No new dependencies or settings.
- Tests use node:test and node:assert. Coverage on new code must stay at or above 80%. No skipped or `.only` tests, no coverage or lint suppressions.
- No secrets in code. Never open `.env` or `.env.example`.
- Create only `src/site/page.ts`, `bin/site.ts`, `test/site.test.ts` and `index.html`. Nothing that exists changes. If the panel's CSS clashes with the page's, solve it in the page's own CSS.
- Keep functions small (SonarQube cognitive complexity at most 15) and avoid duplicated blocks.
- If the SonarQube MCP server is connected, check the new files with it before you finish and fix what it finds.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Done when:
- Opening `index.html` from disk shows the lights playing at the top and the six parts below, in light and dark mode, on a wide window and at 390 px.

Verify (run each as its own plain command):
- npm run typecheck
- node bin/site.ts
- node --test test/site.test.ts

Commit message (orchestrator uses it; do not commit yourself): feat: a project page with the night in lights

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) the summary lines of the verify commands, (4) SonarQube issues found and how you fixed them, (5) anything you were unsure about.
