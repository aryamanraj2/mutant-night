# Demo video, 3:00 at most

Record at 1080p or more, terminal font 18 pt or larger, dark theme, notifications off. Say on screen when something is sped up. Every number below is from the 6-hour run (night2, `runs/night2/`). The voice-over is about 280 words, so there is room to breathe.

How it should look, move and sound is in [VIDEO.md](VIDEO.md).

Rules for this video: do not show fork PR 86 or the mutant on line 33. Say "no test accepted twice", not "nothing runs twice". Say "nothing merges without SonarQube", not "SonarQube catches bad tests": in the 6-hour run it rejected no test. The drill clips (`04d`, `04e`) show a rejection, with a test we planted: say so, and put "drill" on screen. If a clip shows the practice crew, say so on screen.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00 to 0:14 | **Hook.** The picomatch line `case '**/*.*': return ...` (`lib/parse.js:1401`) gets deleted. The original tests: `1998 passing`. | "This is picomatch. I delete one line, and `**/*.*` stops matching `index.js`. All 1,998 of its tests still pass." |
| 0:14 to 0:27 | The best-catch part of the report, with PR 37 on the fork. | "We planted 2,023 bugs like that in one file. 505 got past the tests. Mutant Night works through them while we sleep." |
| 0:27 to 0:55 | **Tirion builds.** A Tirion session on a prompt from `docs/prompts/`, sped up. Then PR 35: SonarQube failed it with 5 security issues, and the same PR passing after Tirion's fix. | "Tirion built the crew from numbered prompts. Nothing merges here until SonarQube passes it. Here it failed our pull request with five security issues, and Tirion fixed the cause. We never touched the gate." |
| 0:55 to 1:20 | **The crew works.** `night-shift.log` with mutant 2ac6e4c4: 02:27 sent back at gate 4, the Coach's advice, 02:29 accepted, PR 119. | "The agents run on Omega. The Hunter has Tirion write one test per bug. The Auditor is not a model: six fixed checks, and the last one is SonarQube on a real pull request. This test caught nothing, so it went back. The Coach gave a hint, and the second try was accepted." |
| 1:20 to 1:58 | **Pull the plug.** One take, with "practice crew" on screen: the notch shows six lights and the count, the log is running. Close the terminal window mid-hunt. The lights turn to outlines, the timer runs. Open a new terminal, same command. The log says `picked up again from mutant ... (stage: hunting)`, the lights come back. Then night2's log: the 23 real pick-ups. | "Now we pull the plug. I close the terminal in the middle of a job. The lights go hollow, the crew is dead. I start it again, and it picks up the same bug at the same step. This is the practice crew. During the real 6-hour run a script killed the crew 23 times. It came back 23 times, and no test was accepted twice." |
| 1:58 to 2:10 | `node bin/verify-log.ts runs/night2/events.jsonl` prints OK. One changed byte in a copy, run again: it names the line. | "Every log line is chained to the one before. Change one byte and it shows." |
| 2:10 to 2:28 | **The morning.** Phone camera: the lid opens, the Mac unlocks, the lights pour out of the real notch. | (Let it play. No voice for the first 4 seconds.) "This is our morning report." |
| 2:28 to 2:45 | `mac-opening-1080p60.mp4`: the first crash, then the finished night. Click "need you", then "still open". Then the project page: "Then we counted again", 168 becomes 355. | "505 bugs, 505 lights. White is caught. Amber needs a person. Dark is still open, and the report says that first. The next day we counted again. The new tests catch 355 of the 505." |
| 2:45 to 2:52 | `phone.mov`: out of the Dynamic Island, then the Lock Screen. | "The same night, on the phone." |
| 2:52 to 3:00 | The last line on the notch, then the repo URL. | "168 bugs can't come back. Mutant Night, built with Tirion, Omega and SonarQube." |

## Clips

| Clip | How | State |
|---|---|---|
| Notch opening on night2, 24 s, 120 fps source | `~/Movies/mutant-night/mac-opening-1080p60.mp4` | recorded |
| Live state: practice crew, a kill by hand, back again, opens by itself | `~/Movies/mutant-night/mac-live-practice.mp4` | recorded, labelled "demo" |
| Phone: Dynamic Island, replay, filter, a light, Lock Screen | `~/Movies/mutant-night/phone.mov`. Cut the black second after the icon opens | recorded |
| Hook | Commands below | to record |
| Tirion building | Any prompt in a new worktree, Tirion window at full size | to record |
| Pull the plug | Practice crew, below | to record |
| Lid opening | Phone camera, below | to record |
| Tamper test | Commands below, on a copy of the log | to record |

### Hook

Works on a copy, never on `~/nightshift-targets/picomatch` itself. Tried on Dec 23.

```sh
rm -rf /tmp/pico && git clone -q ~/nightshift-targets/picomatch /tmp/pico && cd /tmp/pico && cp -Rc ~/nightshift-targets/picomatch/node_modules .
clear
node -p "require('.').isMatch('index.js', '**/*.*')"     # true
sed -i '' '1402d' lib/parse.js && git diff               # one line gone
node -p "require('.').isMatch('index.js', '**/*.*')"     # false
npx mocha --reporter dot | tail -3                       # 1998 passing
```

### Tamper test

```sh
cd ~/mutant-night && cp runs/night2/events.jsonl /tmp/night.jsonl
node bin/verify-log.ts /tmp/night.jsonl                  # OK 1628 events
sed -i '' '700s/mutant/mutans/' /tmp/night.jsonl
node bin/verify-log.ts /tmp/night.jsonl                  # BROKEN at line 700
```

### Lid opening

1. Start the app and let it open once:
   ```sh
   cd ~/mutant-night && apps/notch/build.sh
   NIGHT_RUNS_DIR=$PWD/runs/night2 "apps/notch/build/Mutant Night.app/Contents/MacOS/Notch" &
   ```
2. Press Escape. Then let it open again: `defaults delete dev.mutantnight.notch openedShift`
3. Close the lid, wait 10 seconds, start filming, open the lid. If the Mac asks, unlock with Touch ID. The lights start 0.7 seconds later.
4. For another take, repeat from step 2.

### Pull the plug

The practice crew, with "practice crew" written on screen (README, "Pull the plug yourself"). Have the notch app running with the same `NIGHT_RUNS_DIR`. Close the terminal window in the middle of a job, count to five, open a new one and run the same command. Then cut to night2's log for the real crew: 23 `picked up again` lines (`grep "picked up" runs/night2/night-shift.log`).
