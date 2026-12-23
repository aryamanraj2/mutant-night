# Submission drafts

Aryaman sends all of these. Nothing here has been posted. Deadline: Wed Dec 23, 11:59 PM IST. The posts must be up before that, and their links go into the submission.

## Checklist

- [ ] Repo: https://github.com/aryamanraj2/mutant-night
- [ ] Project page: https://aryamanraj2.github.io/mutant-night/
- [ ] SonarQube Cloud: https://sonarcloud.io/project/overview?id=aryamanraj2_mutant-night (gate passing on `main`)
- [ ] 6-hour log: `runs/night2/` (00:00 to 06:00 IST, Dec 23), and the branch `runs/2026-12-22-night2` with its head hash
- [ ] Demo video, 3 minutes or less
- [ ] Feedback form (below)
- [ ] X post link and LinkedIn post link
- [ ] Every team member registered on the hackathon page, Omega starred

## Project text

**Mutant Night.** A crew of agents that finds the bugs your tests would miss, and writes the tests that catch them, overnight.

It plants small bugs in a codebase, one at a time. When the tests do not notice, Tirion writes a test that does. Six fixed checks decide whether the test stays, and the last one is the SonarQube quality gate on a real pull request. The agents only add tests. They never change production code.

In a 6-hour unattended run on `lib/parse.js` of our picomatch fork, 505 of 2,023 planted bugs got past the old tests. The crew caught 168 of them. 22 need a person and 315 are still open. A script killed the crew 23 times that night. It picked up its work 23 times, and no test was accepted twice.

The next day we ran all 2,023 bugs against the new tests. They catch 355 of the 505, not only the 168 the crew hunted. The mutation score went from 75.0% to 92.6%.

See it: https://aryamanraj2.github.io/mutant-night/

## Feedback form

### Tirion: what worked

- Running it without a window is what made this project possible. `tirion --prompt` with `--format result-json` behaves like any other command, so our Hunter could call it 211 times in one night. The exit codes are clear. Code 75 for a dropped connection told us exactly what to retry.
- Resuming a session by id. A crew that dies in the middle of a hunt continues the same session, with everything it had already read.
- Choosing the model per run. We compared two models on the same 6 bugs by changing two flags.
- It follows long, exact prompts well. The crew was built from about 40 numbered prompts.

### Tirion: what broke

- `--prompt-permission-mode fail-on-ask` ends the whole run at the first question. Tirion writes small probe scripts, then wants to delete them with `rm`, and that is a question. 15 of our 16 stops that night had this cause, and 2 bugs were lost to them.
- When Tirion is killed, commands it started keep running. After our night, 3 probe scripts were still running, each using a full core.
- The saved default profile resolved to a model that did not work for us, so every headless call has to name the profile and the model.
- `session_id` in the result is not the id we passed in with `--session-id`. Both can be resumed, but it took us a while to see that.

### Tirion: what is missing

- A headless mode that says no to one action and carries on, or a list of allowed actions. "May delete files it created itself" would have been enough.
- The SonarQube MCP tools in headless runs. We could use them in the window, but overnight we had to read the gate from the web API.
- A clear message before setup that Vortex needs a paid plan. We found out from the error "Vortex is not enabled for the organization".

### Omega: what worked

- `defineWorkflow` with the durable tool journal. A restarted crew skips the steps that are already done. The warning `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` says when a step could run twice, so we treat it as a bug.
- `SubagentSupervisor` for running Tirion as a worker, and `SqliteMemoryStore` for what the Coach learns during a night.
- Recipe 39 in the cookbook (crash-safe workflow) was our starting point.

### Omega: what broke

- `AgentWorkflowRunner` keeps its checkpoints in memory. After a SIGKILL there is nothing to resume unless you write them to disk yourself on `workflow.checkpointed`. For a framework that promises to survive crashes, we expected that to be the default.
- A kill in the middle of a tool call leaves that step undecided, and the resume then stops. We had to make our tools safe to repeat and continue under a new journal id.
- `sweepStaleSessions` marks a dead session as failed but does not stop the process behind it. We track the process ourselves.
- The docs import from `@omega/core`, the package on npm is `@future-agi/omega-core`.

### Omega: what is missing

- A checkpoint store on disk that is on by default.
- A warning when an agent has no `tools` list. It then only gets the handoff tool, and nothing says so.
- A verifier in `defineTeam` that can really block. A REJECTED is only text, and the run still counts as a success. Our Auditor is plain code for that reason.

## X post

Attach `~/Movies/mutant-night/mac-opening-1080p60.mp4`.

```
We planted 2,023 bugs in one file. 505 got past its tests.

Our agents hunted them all night while a script killed the crew 23 times.

168 can't come back. 315 are still open, and the morning report says so.

For the Night Shift hackathon. @SonarSource @FutureAGI_ @WeMakeDevs
```

First reply:

```
Each light is one bug. White: caught. Amber: needs you. When the crew dies, the lights go hollow, then come back as they were.

Tirion writes each test. Omega keeps the crew going. Nothing merges until SonarQube passes it.

aryamanraj2.github.io/mutant-night
```

## LinkedIn post

Attach the same clip. Type @Sonar, @Future AGI and @WeMakeDevs by hand, so that LinkedIn makes them real tags.

```
I deleted one line from picomatch, the glob matcher many JavaScript tools use. **/*.* stopped matching index.js. All 1,998 tests still passed.

So we built a crew that looks for bugs like that at night. It plants 2,023 small bugs in one file, one at a time. 505 of them got past the old tests. For each one, Tirion writes a test that catches it. Six fixed checks decide whether the test stays, and nothing merges until SonarQube passes the pull request.

A script also killed the whole crew at random, 23 times in 6 hours. The crew runs on Omega. It picked up its work every time, and no test was accepted twice.

What we woke up to is in the video. One light per bug:

168 white: caught, they can't come back unnoticed
22 amber: these need a person
315 dark: still open

The dark ones come first in the report. A morning report that only shows the wins is not much use at 7 a.m.

The next day we ran all 2,023 bugs again. The new tests catch 355 of the 505, because many of them catch more than the one bug they were written for.

Built for the Night Shift hackathon by @WeMakeDevs with @Sonar and @Future AGI.

aryamanraj2.github.io/mutant-night
```
