# Task 31: Settings example and README match the code

Context: Second chances (27), auto-merge (28), the Coach (29) and its memory (30) added settings and behaviour that `.env.example` and `README.md` do not mention. Judges read both. This task changes only these two text files, no code. Every statement you write must be true for the code in this folder: check it in the source before you write it.

Build:
1. `.env.example` (it holds no secrets; you may read and edit it with your file tools, never through the shell). Keep the existing order, comment style and values, except:
   - After `HUNT_MAX_ATTEMPTS`, add as commented optional lines, each with a one-line comment: `HUNT_MAX_SEND_BACKS=2` (times a rejected test goes back to the Hunter, 0 to 5, default 2), `AUTO_MERGE=1` (1 = squash-merge a test's pull request into the fork's base branch after SonarQube passed that exact commit; default off), `COACH=1` (1 = the Coach turns each rejection into advice for the next try and remembers lessons from finished mutants; default off).
   - After `FAKE_STEP_MS`, as commented optional lines for the fake crew: `FAKE_SEND_BACK_EVERY=3` and `FAKE_COACH=1`. Read `src/agents/fake.ts` and `bin/night-shift.ts` for what they do.
   - A new short section "Traces (optional)": `FI_API_KEY=`, `FI_SECRET_KEY=`, `FI_PROJECT_NAME=`, with a comment that Omega sends traces to Future AGI when the keys are set, and that they are secrets.
   - `TIRION_BASE_MODEL=claude-sonnet-5-6`. Replace the comment line "The overnight run switches the profile to Bedrock (credentials live in ~/.aws, never here)." with one that says the crew runs the Hunter and the Coach on this profile and model.
   - In the `OMEGA_MODEL` comment, replace "The night uses Amazon Nova 2 Lite on Bedrock, signed with AWS_PROFILE and AWS_REGION below," with wording that this is an example: Amazon Nova 2 Lite on Bedrock is one tested choice, signed with AWS_PROFILE and AWS_REGION below.
2. `README.md`. Same plain, short style as now. Do not touch the results table (it stays TBD) or the claims about the quality gate.
   - How it works: name the Coach in the paragraph, and show in the diagram that the Auditor sends a failed test back to the Hunter through the Coach. Plain ASCII, as now.
   - Hunter: it gets a rejected test back with the reason, at most `HUNT_MAX_SEND_BACKS` times (default 2).
   - Auditor: a failed gate, including failed SonarQube conditions and issues, sends the test back while a try is left; a SonarQube timeout rejects. With `AUTO_MERGE=1` it squash-merges the pull request into the fork's base branch once SonarQube passed that exact commit, and each test must be in its own new file. Never upstream.
   - A new Coach entry (`src/agents/coach.ts`, `src/agents/lessons.ts`): with `COACH=1`, an Omega agent whose model is Tirion. It turns a rejection into short advice for the next try, and reads lessons from finished mutants of the same run, kept in Omega's `SqliteMemoryStore`. It is advice only: it cannot change a verdict, and if it fails the Hunter gets the raw reason.
   - Workflow: the send-back is a bounded loop edge in the Omega workflow.
   - Store: the lifecycle line must include the way back from `auditing` to `hunting`; read `src/store/db.ts`.
   - Real night: add `AUTO_MERGE=1 COACH=1` to the example command.
   - AI tools used: prompts `docs/prompts/01` to `31`. For the SonarQube MCP server, say that the interactive builds used it, and that headless builds were checked on the pull request instead. Replace "During the runs it used Tirion's `chatgpt` profile" with: its profile and model come from `TIRION_PROVIDER_PROFILE` and `TIRION_BASE_MODEL`; the test runs on Dec 21 and 22 used the `chatgpt` profile, and Sonnet 5.6 on the `claude-plan` profile replaced it after doing better on the same mutants (6 of 6 against 2 of 6). The Reporter's summary call "can use" a model through Omega (`OMEGA_MODEL`), with the numbers-only fallback; do not say that Nova wrote a report.
   - Repo layout: add the Coach to the `src/agents/` line.

Constraints:
- Change only `.env.example` and `README.md`. No code, no tests, no new files, no dependencies.
- Never open `.env`. No secrets, no personal paths.
- No claim about results of a 6-hour run: there is none yet.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.
- Work only inside this worktree. Do not use the network.

Done when:
- Every optional setting that `src/agents/real.ts` and `bin/night-shift.ts` read is in `.env.example`.
- The README describes the send-back, auto-merge, the Coach and its memory, and nothing in it contradicts the code.

Verify (run each as its own plain command, no command substitution, no pipes or redirects):
- npm run typecheck
- npm test

Commit message (orchestrator uses it; do not commit yourself): docs: settings example and README cover second chances, auto-merge and the Coach

Report back with: (1) what you changed in 3 to 6 lines, (2) files changed, (3) the summary lines of the verify commands, (4) any README statement you could not confirm in the code, (5) anything you were unsure about.
