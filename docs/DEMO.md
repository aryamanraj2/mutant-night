# Demo video, 3:00 at most

Record at 1080p or more, terminal font 18 pt or larger, dark theme, notifications off. Say on screen when something is sped up. Every number below is from the 6-hour run (night2, `runs/night2/`). The voice-over is about 280 words, so there is room to breathe.

Rules for this video: do not show fork PR 86 or the mutant on line 33. Say "no test accepted twice", not "nothing runs twice". Say "nothing merges without SonarQube", not "SonarQube catches bad tests": it has rejected no test. If a clip shows the practice crew, say so on screen.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00 to 0:14 | **Hook.** The picomatch line `case '**/*.*': return ...` (`lib/parse.js:1401`) gets deleted. The original tests: `1998 passing`. | "This is picomatch. I delete one line, and `**/*.*` stops matching `index.js`. All 1,998 of its tests still pass." |
| 0:14 to 0:27 | The best-catch part of the report, with PR 37 on the fork. | "We planted 2,023 bugs like that in one file. 505 got past the tests. Mutant Night works through them while we sleep." |
| 0:27 to 0:55 | **Tirion builds.** A Tirion session on a prompt from `docs/prompts/`, sped up. Then PR 35: SonarQube failed it with 5 security issues, and the same PR passing after Tirion's fix. | "Tirion built the crew from numbered prompts. Nothing merges here until SonarQube passes it. Here it failed our pull request with five security issues, and Tirion fixed the cause. We never touched the gate." |
| 0:55 to 1:20 | **The crew works.** `night-shift.log` with mutant 2ac6e4c4: 02:27 sent back at gate 4, the Coach's advice, 02:29 accepted, PR 119. | "The agents run on Omega. The Hunter has Tirion write one test per bug. The Auditor is not a model: six fixed checks, and the last one is SonarQube on a real pull request. This test caught nothing, so it went back. The Coach gave a hint, and the second try was accepted." |
| 1:20 to 1:58 | **Pull the plug, on the real crew.** One take: the notch shows six lights and the count, the log is running. Close the terminal window mid-hunt. The lights turn to outlines, the timer runs. Open a new terminal, same command. The log says `picked up again from mutant ... (stage: hunting)`, the lights come back. | "Now we pull the plug. I close the terminal in the middle of a job. The lights go hollow, the crew is dead. I start it again, and it picks up the same bug at the same step. During the 6-hour run a script killed the crew 23 times. It came back 23 times, and no test was accepted twice." |
| 1:58 to 2:10 | `node bin/verify-log.ts runs/night2/events.jsonl` prints OK. One changed byte in a copy, run again: it names the line. | "Every log line is chained to the one before. Change one byte and it shows." |
| 2:10 to 2:28 | **The morning.** Phone camera: the lid opens, the Mac unlocks, the lights pour out of the real notch. | (Let it play. No voice for the first 4 seconds.) "This is our morning report." |
| 2:28 to 2:45 | `mac-opening-1080p60.mp4`: the first crash, then the finished night. Click "need you", then "still open". Scroll the page to "What went wrong". | "505 bugs, 505 lights. White is caught. Amber needs a person. Dark is still open: 315 of them, and the report says that first." |
| 2:45 to 2:52 | `phone.mov`: out of the Dynamic Island, then the Lock Screen. | "The same night, on the phone." |
| 2:52 to 3:00 | The last line on the notch, then the repo URL. | "168 bugs can't come back. Mutant Night, built with Tirion, Omega and SonarQube." |

## Clips

| Clip | How | State |
|---|---|---|
| Notch opening on night2, 24 s, 120 fps source | `~/Movies/mutant-night/mac-opening-1080p60.mp4` | recorded |
| Live state: practice crew, a kill by hand, back again, opens by itself | `~/Movies/mutant-night/mac-live-practice.mp4` | recorded, labelled "demo" |
| Phone: Dynamic Island, replay, filter, a light, Lock Screen | `~/Movies/mutant-night/phone.mov`. Cut the black second after the icon opens | recorded |
| Hook | `runs/night2/best-catch.txt` has every command's output. Show it on a copy of picomatch at `b99e160` | to record |
| Tirion building | Any prompt in a new worktree, Tirion window at full size | to record |
| Pull the plug on the real crew | During the real run, below | needs the run |
| Lid opening | Phone camera, below | to record |
| Tamper test | On a copy of `events.jsonl`, never on the real one | to record |

### Lid opening

1. Start the app and let it open once:
   ```sh
   cd ~/mutant-night && apps/notch/build.sh
   NIGHT_RUNS_DIR=$PWD/runs/night2 "apps/notch/build/Mutant Night.app/Contents/MacOS/Notch" &
   ```
2. Press Escape. Then let it open again: `defaults delete dev.mutantnight.notch openedShift`
3. Close the lid, wait 10 seconds, start filming, open the lid. If the Mac asks, unlock with Touch ID. The lights start 0.7 seconds later.
4. For another take, repeat from step 2.

### Pull the plug on the real crew

Have the notch app running with `NIGHT_RUNS_DIR` set to the run's directory. Wait for a `hunter ... Tirion attempt` line, then close the terminal window. Count to five on camera, open a new terminal and start the same command again. If there is no real run, use the practice crew (README, "Pull the plug yourself") and write "practice crew" on screen.
