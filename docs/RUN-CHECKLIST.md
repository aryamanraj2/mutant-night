# Run checklist: 1-hour daytime test and the 6-hour night

Owned by the orchestrator. Commands run in your own terminal (no `!` prefix). Secrets stay in `.env` and `~/.aws`; never paste them into chat.

Run files live outside the repo and outside any scratchpad (a reboot clears those):
- `~/nightshift-runs/env.sh`: sources `.env` and sets the target variables (picomatch fork, `REPORT_AT_END=1`). It still sets the Hunter to `chatgpt` / `gpt-6-luna`; the commands in HANDOFF.md override that with `claude-plan` / `claude-sonnet-5-6`, so runs now use the Claude plan.
- `~/nightshift-runs/cache/`: cached Stryker reports for picomatch `b99e160`: `lib/picomatch.js` (238 mutants, 69 survived) and `lib/parse.js` (2023 mutants, 505 survived).

## A. Before every run

1. Main is current: `cd ~/mutant-night && git checkout main && git pull --ff-only && npm ci && npm test`
2. Fork is clean on `b99e160`: `git -C ~/nightshift-targets/picomatch status --short` (empty) and `git -C ~/nightshift-targets/picomatch rev-parse --short HEAD` (`b99e160`).
3. Remove the previous run's fork worktrees:
   ```sh
   git -C ~/nightshift-targets/picomatch worktree list
   git -C ~/nightshift-targets/picomatch worktree remove --force <each path except the main clone>
   git -C ~/nightshift-targets/picomatch worktree prune
   ```
4. Fork CI off (it runs a 22-job matrix on every PR, and gate 6 uses SonarCloud Automatic Analysis, not the fork's CI): `gh workflow disable test.yml --repo aryamanraj2/picomatch`. Turn it back on after Wednesday with `gh workflow enable`.
5. Bedrock probe (the Reporter summary; the report falls back to the numbers if this fails):
   ```sh
   AWS_PROFILE=nightshift aws bedrock-runtime converse --region us-east-2 --model-id us.amazon.nova-2-lite-v1:0 \
     --messages '[{"role":"user","content":[{"text":"Say hi in 3 words."}]}]' --inference-config '{"maxTokens":20}' \
     --query "output.message.content[0].text" --output text
   ```
   On Dec 21 every route threw "Too many tokens per day". If it still does, run anyway: the summary will be the fallback.
6. Optional: put the Discord webhook into `.env` as `DISCORD_WEBHOOK_URL=` by hand. It is a secret: not in chat, not in a commit.
7. Mac: on power, lid open, Low Power Mode off, no pending macOS update restart. Close interactive Tirion sessions and keep Claude Code use low during the run, because they share the Claude plan limit with the Hunter.
8. A fresh runs dir with the Stryker cache:
   ```sh
   export R=~/nightshift-runs/<name>        # day1h for the test, night1 for Monday night
   mkdir -p $R/saboteur && cp ~/nightshift-runs/cache/*.json $R/saboteur/
   ```

## B. 1-hour daytime test

```sh
cd ~/mutant-night && . ~/nightshift-runs/env.sh && export NIGHT_RUNS_DIR=$R
caffeinate -dimsu env NIGHT_HOURS=1 CHAOS=1 CHAOS_MIN_MINUTES=8 CHAOS_MAX_MINUTES=15 node bin/watchdog.ts --real
```
In a second terminal: `tail -f ~/nightshift-runs/day1h/night-shift.log`. Do not answer anything and do not touch the fork. Ctrl-C stops the night cleanly (exit 130, no report).

Passes when:
- The watchdog exits 0, and the log ends with `watchdog.deadline` then `report.written`. `node bin/verify-log.ts $R/events.jsonl` prints OK.
- There are at least 2 Insomnia kills, and each restart resumed (no unit reached `accepted` twice, and every survivor was hunted by at most one Tirion at a time).
- At least 3 mutants are accepted, each with a fork PR whose SonarCloud gate is OK.
- After the exit, `pgrep -fl "night-shift|tirion-worker|tirion|mocha"` shows nothing from this run.
- `$R/morning-report.html` opens, and its numbers match the store. Discord got the message if the webhook is set.
- Record for the night: units per hour, Hunter retries and backoffs (claude-plan limits), and the gate 6 wait times. 6 × the hourly rate is the night's expected yield.

When it ends, tell the orchestrator "1h done". It reads `$R` directly and turns any problem into a fix prompt before the night.

## C. First 6-hour night (Monday)

Run A again with `R=~/nightshift-runs/night1` (step 8 copies both cached reports), then:
```sh
cd ~/mutant-night && . ~/nightshift-runs/env.sh && export NIGHT_RUNS_DIR=$R
caffeinate -dimsu env TARGET_FILE=lib/parse.js NIGHT_HOURS=6 CHAOS=1 ANCHOR_MINUTES=15 node bin/watchdog.ts --real
```
- Target is `lib/parse.js`: the 1-hour test cleared about 33 mutants an hour, so `lib/picomatch.js` (69 survivors) would run dry after about 2 hours and end the night early. `parse.js` has 505.
- `ANCHOR_MINUTES=15` pushes the log head hash to `runs/<date>-night1` on GitHub (needs task 19 merged and pulled).
- Chaos uses its defaults (a kill every 5 to 25 minutes). Write down the start time.
- Do not touch the machine or answer anything until the deadline. A human answer breaks the unattended streak (Idea.md, rule 5).
- In the morning: `node bin/verify-log.ts $R/events.jsonl`, open `$R/morning-report.html`, check Discord, then tell the orchestrator "night done". Keep `$R` as it is: it is the submission's evidence (the 6+ hour log and the hash chain).
