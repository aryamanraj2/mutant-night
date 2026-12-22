# Task 24: The crew recaps the night in a voice note

Context: The hackathon's Best Morning Report prize lists "a short voice note read out by your agents" as an idea, and docs/Idea.md section 5 has it as a stretch: the agents recap the night as rivals. The run happens on macOS, which ships `/usr/bin/say` and `/usr/bin/afconvert`, so this needs no service, key or dependency. This task builds the module only. A later task wires it into `bin/report.ts`.

Build:
1. `src/report/voice.ts`:
   - `export type Speaker = "saboteur" | "hunter" | "auditor" | "insomnia" | "reporter"`
   - `export interface VoiceLine { speaker: Speaker; text: string }`
   - `export function buildRecap(data: ReportData): VoiceLine[]`: pure and deterministic, no model. 7 to 10 lines, 90 to 130 words in all for a normal night (about 45 seconds). A running argument between the crew, every claim taken from `data`:
     - reporter opens with good morning and how the shift ended up (new tests, score before and after).
     - saboteur brags: how many bugs it planted that the suite missed (survivedCount from summary.ts), and the file name.
     - hunter answers with how many it caught.
     - auditor cuts in with how many it refused and the most common reason in plain words (map gates 1 to 6 to a short phrase), or, with no rejections, says it has nothing to complain about and is suspicious.
     - insomnia admits how many times it killed the crew; hunter or reporter replies with the number of repeated steps ("and we repeated nothing" only when it is 0, else the honest number).
     - reporter closes with what needs the human (stuck count) or says nothing does.
     Dry humour, short sentences that sound right read aloud. No symbols a voice reads badly: say "percent", "to" instead of an arrow, file names without the path ("parse dot js"). Correct singular and plural. Zero accepted must be admitted plainly and still be a coherent recap. No kills: leave the Insomnia lines out. A null score: leave the score out.
   - `export function concatWav(parts: Buffer[], gapMs: number): Buffer`: joins PCM WAV files that share one format into one valid WAV with `gapMs` of silence between parts. Walk the RIFF chunks to find `fmt ` and `data` (say may write extra chunks, and chunks are padded to an even size). Throw a clear Error on an empty list, a non-RIFF buffer, a missing chunk, a non-PCM format, or formats that differ.
   - `export interface VoiceOptions { platform?: NodeJS.Platform; run?: (command: string, args: string[]) => Promise<void>; voices?: Partial<Record<Speaker, string>>; gapMs?: number }`
   - `export async function writeVoiceNote(lines: VoiceLine[], outFile: string, opts?: VoiceOptions): Promise<{ ok: true; file: string } | { ok: false; reason: string }>`: never throws. When the platform is not darwin: `{ ok: false, reason: "voice notes need macOS" }` and nothing is run. Otherwise, in a fresh mkdtemp directory that is always removed: for each line write the text to a file and run `/usr/bin/say -v <voice> -o <n>.wav --file-format=WAVE --data-format=LEI16@22050 -f <n>.txt`; join with `concatWav`; run `/usr/bin/afconvert -f m4af -d aac <joined.wav> <tmp.m4a>`; then move the result to `outFile` by writing `<outFile>.tmp` next to it and renaming. Text always goes through the file, never on the command line. Default runner: execFile by absolute path, 60 s timeout, no shell.
   - Default voices: reporter Samantha, saboteur Fred, hunter Daniel, auditor Moira, insomnia Zarvox. If say fails with a voice, retry that line once without `-v`. Default gap 350 ms.
2. `test/voice.test.ts`: recap for a normal night (line count, word count, every number appears, the right speakers), one accepted (singular), zero accepted, no kills, repeated steps > 0, null score, no rejections, none stuck; concatWav with an extra odd-sized chunk, the exact gap length in bytes, and each error; writeVoiceNote with a fake runner that writes small WAVs: arguments, text never in the argv, the temp dir removed on success and on failure, no half-written outFile, the voice retry, a failing afconvert, and linux. No test may call the real `say`.

Interfaces you must match: `ReportData` from `src/report/data.ts`; `survivedCount`, `percentText` from `src/report/summary.ts`. Task 23 (another branch) is changing html.ts and adding fields to data.ts: do not edit either, and use only the fields that exist now.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing. Before finishing, check SonarQube issues for the files you touched via the SonarQube MCP server and fix them. If the MCP tools are not available in this session, say so; do not reach SonarQube through the shell or the network. Keep functions small (cognitive complexity under 15), no nested ternaries, no nested template literals.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- No new dependencies. Never open .env or .env.example. Work only inside this worktree. Every number and sentence in the report must come from the store or the log: never invent, round up or pad.
- Create only `src/report/voice.ts` and `test/voice.test.ts`.

Done when:
- All cases above have passing tests, and your report includes the full recap text for one made-up normal night.

Verify (run each as its own plain command, no command substitution, and paste the summary output):
- npm run typecheck
- npm test
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): feat: voice note where the crew recaps the night

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
