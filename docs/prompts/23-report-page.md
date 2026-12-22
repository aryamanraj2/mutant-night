# Task 23: Morning report people want to read

Context: `src/report/html.ts` renders `morning-report.html` from `ReportData` (`src/report/data.ts`). It is correct but reads like a log dump: one card per mutant, times in UTC, the full log inline, nothing to look at. The hackathon has a Best Morning Report prize; the judges want it "clear, useful, honest about what went wrong and fun to read", and say a report that admits what went wrong beats one that only shows wins. The reader has coffee and one minute. See docs/Idea.md section 5 "Morning report". A real night has 50 to 200 mutants.

Build:
1. `src/report/data.ts` (add fields, keep every existing one):
   - `ReportMutant.original: string | null` (from `opts.original`, for every mutant, not only the scariest).
   - `ReportOptions.timeZone?: string` (IANA name; default: the machine's zone). `ReportData.timeZone: string`. Export `localTime(ts: string, timeZone: string): string` returning 24-hour `HH:MM` (returns the input when the date is invalid), and use it in the scariest sentence and in the HTML instead of the two UTC `hhmm` helpers.
   - `window.hours: number | null`: hours from the first event to the last, one decimal.
   - `marks: Array<{ ts: string; kind: "accepted" | "rejected" | "stuck" | "kill" | "resume"; label: string }>` in log order, from the events audit.accepted, audit.rejected, hunt.stuck, chaos.kill, crew.resumed. The label is the event message.
   - `rejectionsByGate: Array<{ gate: number; count: number; reason: string }>`: grouped by gate, most frequent first; reason is the first line of the first rejection without its "gate N: " prefix.
   - `awards: Array<{ title: string; text: string }>`: facts with a sense of humour, each left out when the log has no data for it:
     - "Fastest catch": the accepted mutant with the shortest time between its first hunt.attempt and its audit.accepted.
     - "Most stubborn": the accepted mutant with the most attempts, only when attempts > 1.
     - "Rudest awakening": the first chaos.kill that has a later crew.resumed, with the seconds between them and the stage it resumed at (crew.resumed `data.stage`).
     - "Best excuse": the first hunt.stuck whose reason starts with "equivalent:", quoting that reason (at most 160 characters, cut on a word).
     - "Busiest hour": the local clock hour with the most audit.accepted events, only when there are at least 3 in it.
2. `src/report/html.ts`: `renderHtml(data: ReportData, summary?: string, extras?: { audioSrc?: string; transcript?: Array<{ speaker: string; text: string }> }): string`. One self-contained page: inline CSS and inline SVG, no JavaScript, no external requests, every dynamic string through `escapeHtml`. Light and dark. Readable at 390 px and at 1200 px. Sections in this order:
   1. Masthead: "Good morning." as the h1, then the local date, the shift ("20:37 to 21:37, 1.0 h unattended") and the target repo and file. Below it one big line: `N new tests. Mutation score A% → B%.` Then the summary paragraph.
   2. The voice note, only with `extras.audioSrc`: `<audio controls preload="none">` and the transcript in a `<details>`. `audioSrc` is a relative file name; ignore it unless it matches /^[\w.-]+$/.
   3. "The bug nobody would have caught": the scariest mutant as a two-line diff (minus line = original, plus line = replacement, file and line above it), then its sentence and its PR link. When `original` is null show only the sentence.
   4. "The night at a glance": one inline SVG (viewBox width 1000, scales to the container) with a local-time axis, a tick every hour (every 15 minutes when the night is under 2 hours), and one lane each for accepted, rejected and stuck, with a mark per event; kills are vertical dashed lines through all lanes. Never colour alone: a different mark shape per lane, and lane names as text with their counts. `role="img"` with an aria-label that states the counts. Each mark has a `<title>` with local time and label.
   5. "What went wrong": before any list of wins. Rejections by gate with counts and a plain-English meaning of the gate (1 touched non-test files, 2 tried to cheat, 3 broke on the original code, 4 did not catch the bug, 5 broke the suite, 6 failed or got no SonarQube quality gate), the Insomnia line (kills, resumes, repeated steps, orphaned Tirions), and how many mutants are still open. Single rejections go in a `<details>`.
   6. "Needs you": each stuck mutant with its reason and one line saying what to do ("Read the reason. If you agree it is equivalent, ignore it; if not, write the test."). At most 5 shown, the rest in a `<details>`.
   7. "Shift awards": one line per award; left out when there are none.
   8. "New tests": a compact table (local time, file:line, what changed as original → replacement, PR as `#35` linking to the PR). First 10 rows visible, the rest in a `<details>` with their count. Keep the rule that only https://github.com/ URLs become links.
   9. "Full log": the timeline table inside a closed `<details>`.
   10. Footer: log verified or NOT verified with the event count and head, the command `node bin/verify-log.ts <runs dir>/events.jsonl`, generated time.
   Voice: short, plain sentences, dry humour, no exclamation marks, no emoji. When nothing was accepted the big line must say so plainly ("No new tests tonight."), and the page must still make sense.
   Design: this is a night-shift handover note, not a SaaS dashboard. One accent colour, system font for text, monospace for code, no gradients, no card around everything, generous line height, real hierarchy from size and spacing.
   Split the file if it passes about 300 lines: `src/report/chart.ts` for the SVG.
3. `src/report/terminal.ts`, `src/report/summary.ts`, `src/report/discord.ts`, `bin/report.ts`: change only what the new types force you to.
4. Tests in the existing report test files, plus `test/report-chart.test.ts` if you split: local time in a fixed zone (Asia/Kolkata: 2026-12-21T15:07:40Z is 20:37) and invalid dates; hours; marks order; gate grouping; each award present and absent; diff with and without original; escaping of a reason, replacement and transcript line that contain `<script>`; audioSrc rejected for `../x` and `https://x`; zero accepted; 100 accepted puts 90 in the details; empty log; the page has no `<script` and no `http` resource other than GitHub links; the SVG has one mark per event and its aria-label has the counts. Never weaken an assertion except where this task changes the wording it checks.

Interfaces you must match: `buildReport(store, eventsFile, opts)`, `renderHtml(data, summary)` as called in `bin/report.ts`, `ReportData` as used by summary.ts, discord.ts and terminal.ts. Task 24 (another branch) adds `src/report/voice.ts`: do not create it and do not call it.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15), no nested ternaries, no nested template literals.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- No new dependencies. Never open .env or .env.example. Work only inside this worktree. Every number and sentence in the report must come from the store or the log: never invent, round up or pad.
- Change only src/report/*, bin/report.ts (if forced) and the report tests.

Done when:
- Every section above renders in that order, and all cases above have passing tests.

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: morning report as a one-page handover

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
