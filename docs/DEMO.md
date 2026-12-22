# Demo video storyboard (3:00 max)

Record at 1080p, terminal font 18pt or larger, dark theme. Voice-over is short and plain. Speed up anything slow (2x to 8x) and say so on screen.

| Time | Shot | What is on screen | Voice-over |
|---|---|---|---|
| 0:00 to 0:15 | Hook | picomatch fork: coverage 100% badge or `c8` summary, then one surviving mutant from the Stryker report (a flipped condition in `lib/parse.js`) | "picomatch has full coverage. This bug still gets past its tests. Mutant Night finds bugs like this overnight and writes the test that catches each one." |
| 0:15 to 0:40 | How it was built | Split: a Tirion session working on a prompt from `docs/prompts/`, then the GitHub PR list for this repo (PRs #1 to #18), one PR's SonarQube check passing | "Tirion wrote every line of product code, from 20 numbered prompts. Claude Code planned and reviewed. Every PR passed the SonarQube quality gate, never edited." |
| 0:40 to 1:05 | The crew | Pipeline diagram from the README, then `night-shift.log` scrolling: saboteur, hunter, auditor lines for one mutant | "The Saboteur plants bugs with StrykerJS. The Hunter runs Tirion headless to write a test. The Auditor is not a model: six deterministic gates, ending with the SonarQube gate on a real PR." |
| 1:05 to 1:45 | Pull the plug | Live: `tail -f night-shift.log` in one pane; in another, `kill -9` the crew's process group mid-hunt (or wait for an `insomnia: kill` line). Watchdog restarts; the log shows `resumed at stage hunting`/`auditing`, the orphaned Tirion is killed, the same mutant finishes once | "Insomnia kills the whole crew at random all night. Watch: killed mid-job. The watchdog restarts it, the crew resumes at the saved step, and nothing runs twice." |
| 1:45 to 2:05 | The proof | `node bin/verify-log.ts runs/night1/events.jsonl` prints OK; then edit one byte in a copy and run it again: it names the broken line. Then GitHub: the `runs/<date>-night1` branch, `head.json` with the same head hash | "Every event is hash-chained. Change one byte and verification fails. Every 15 minutes the head hash goes to GitHub, so the log can't be rewritten in the morning." |
| 2:05 to 2:40 | Morning report | `runs/night1/morning-report.html`: headline, score before and after, accepted / rejected / stuck counts, Insomnia kills, rejection reasons, PR links. Click one fork PR: the new test, the SonarQube gate passed. Discord message if set | "After 6 unattended hours: N tests added, M rejected by the Auditor and why, K kills, all resumed. Each test is a PR on our fork with a passing quality gate." |
| 2:40 to 3:00 | Close | README top section with the results table, repo URL | "Mutant Night. Agents that only add tests, and prove what they did at night. Built with Tirion, Omega and SonarQube Cloud." |

## Clips to capture (in this order of risk)

1. Pull-the-plug: record it on a short fresh run (`NIGHT_HOURS=1 CHAOS=1 CHAOS_MIN_MINUTES=2 CHAOS_MAX_MINUTES=4`, its own runs dir) after the 6-hour run ends, never during it. Or record a manual kill: `pkill -9 -g <crew pgid>`.
2. Tamper test on a copy of `events.jsonl`, never on the real one.
3. Morning report and the anchor branch, after the run.
4. Tirion building: any session from `~/mn-*` worktrees, or replay of prompt 20.

Fill N, M, K from the run before recording the voice-over.
