# Setup: get from zero to building in about 30 minutes

Read [Idea.md](Idea.md) first for what we are building and why. This file is only the steps. Do them in order. Never paste a key or token into a chat, an issue or a commit.

Works on macOS or Linux. Omega's CLI-worker supervision is untested on Windows.

---

## 1. Accounts and access

1. **Register on the hackathon page** and join the team: https://www.wemakedevs.org/hackathons/nightshift (every member must register).
2. **GitHub:** accept Aryaman's collaborator invite to `aryamanraj2/mutant-night` (check your email or https://github.com/notifications).
3. **SonarQube Cloud:** go to https://sonarcloud.io and choose **Log in with GitHub** once. Tell Aryaman when done so he can add you to the `aryamanraj2` organization. Do not start any trial and do not create your own organization.
4. **Star** https://github.com/future-agi/omega (enters you in the Apple HomeView draw).

## 2. Machine prerequisites

```sh
# Node 22.18 or newer (Omega needs node:sqlite and type stripping)
nvm install 22 && nvm alias default 22
node -v                      # must print v22.18.0 or higher

# GitHub CLI
brew install gh              # or your package manager
gh auth login
```

If you use nvm and had global npm tools on an older Node, reinstall them on the new version afterwards (`npm ls -g` on the old version shows the list).

## 3. Tirion (our main build tool, required by the rules)

Tirion is Sonar's coding agent, a terminal harness like Claude Code. You choose the model inside it. We connect it to SonarQube through MCP (section 6) so it can see and fix SonarQube issues while it works.

```sh
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh
```

Open a **new terminal**, run `tirion`, and walk through setup:

| Screen | Choose |
|---|---|
| Provider | **OpenAI**, then **ChatGPT sign-in** with your **ChatGPT Pro** account. Pro unlocks the frontier GPT models with large limits. (A Go plan only shows the small "Luna" models; Pro should show the full ones.) |
| Model | The strongest GPT model the list shows as "covered by your subscription". Use a smaller one only for quick edits. |
| Reasoning effort | **high** |
| Access level | **Workspace** (edits and commands inside the repo run freely; anything outside asks first) |

Add fallbacks for when ChatGPT usage runs low. In Tirion run `/config provider-profiles` and add:

1. **GitHub Copilot** (sign in with your Copilot Pro account). Strong models, but a monthly premium-request limit.
2. **Google Gemini API**. Your Gemini Pro app subscription does **not** include API access. Get a free key at https://aistudio.google.com/apikey and paste it into Tirion's prompt (it stores it locally).

Switch provider in a session when one hits its limit; the work and the repo state carry over.

Docs if anything looks different: https://www.tirioncode.com/docs/

## 4. Omega CLI (the agent runtime)

```sh
npm i -g @future-agi/omega
omega --version              # 1.4.0 or newer
omega doctor
omega login
```

At the `omega login` menu choose **4) Sign in with OAuth / subscription**, then **GitHub Copilot**. It shows a code; open https://github.com/login/device, enter the code, approve.

**Never choose option 1** (Claude Code as Omega's code worker). Tirion is our only code worker; that is how we score the "Best" tier.

npm warning: Omega's own docs and cookbook import `@omega/core`. Those are private aliases inside Omega's repo. On npm, always install and import `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`. Never install anything from the `@omega/*` scope.

## 5. Get the repo running

```sh
gh repo clone aryamanraj2/mutant-night
cd mutant-night
npm install
cp .env.example .env
```

Fill in `.env`:

- `SONAR_TOKEN`: make **your own** token at sonarcloud.io > avatar > My Account > Security > Generate (type: Personal). Copy it immediately, it is shown once.
- `SONARQUBE_ORG` and `SONAR_PROJECT_KEY` are already filled in (`aryamanraj2`, `aryamanraj2_mutant-night`).
- Leave AWS values empty. Bedrock is only on the machine that runs the overnight crew (Aryaman's).

`.env` is gitignored. Check before every commit that it is not staged.

## 6. Connect Tirion to SonarQube (MCP, not Vortex)

Vortex is **not available on SonarQube Cloud's free plan** (`tirion vortex setup` fails with "Vortex is not enabled for the organization"). The organizers confirmed it is not required. Skip it.

Instead, give Tirion SonarQube through its MCP server, after Aryaman has added you to the SonarQube organization:

1. In the repo folder run `tirion`.
2. Run `/config mcp-servers` (or `/mcp`) and choose **Add SonarQube**.
3. Use SonarQube Cloud (EU), organization `aryamanraj2`, and your own Personal token. Read-only is fine.
4. Ask Tirion "list open SonarQube issues for project aryamanraj2_mutant-night" to confirm it works.

Every build prompt ends with "check SonarQube issues for the files you touched via the SonarQube MCP and fix them". The hard gate is CI: every PR is analysed and must pass the quality gate before merge.

## 7. How we work

1. Pull `main`, then make a branch per piece of work: `git switch -c feat/<short-name>`.
2. Build with **Tirion**. Plan first, then build. Keep commits small and frequent: the Sonar judges look at the history of SonarQube issues found and fixed.
3. Every module ships with tests (`node:test`). The quality gate needs **80% coverage on new code**.
4. Push, open a PR, wait for the SonarQube check, merge only when it passes. Never edit the quality gate.
5. Screen-record one or two Tirion sessions on your part. We need clips for the 3-minute demo.

Other AI tools (Claude Code, Gemini, ChatGPT) are fine for planning, review and questions, but Tirion writes the code. Tell Aryaman which other tools you used so the README lists them.

## 8. Rules for every commit

- No secrets. No `.env`. No tokens in code, tests, logs or screenshots.
- No AI co-author trailers (no `Co-Authored-By` lines).
- No code from before Dec 17. Write everything fresh in this repo.
- No employer code or data.

## 9. Who owns what

| Person | Owns | Starts with |
|---|---|---|
| Aryaman | Omega workflow, SQLite store, checkpoints, run log + hash chain, watchdog, Insomnia | Skeleton from the build prompt (store, log, workflow, crash test) |
| Teammate 1 | Scout + Saboteur: SonarQube MCP client, StrykerJS on the target forks, survivor parsing | `src/sonar/mcp.ts`, then `src/agents/saboteur.ts` |
| Teammate 2 | Hunter + Auditor + Reporter: Tirion headless wrapper, worktrees and PRs, cheating checks, morning report | `bin/tirion-worker.sh`, `src/agents/auditor.ts` |

Everyone codes against the shared interfaces in `src/store/db.ts` (mutant rows and statuses) and `src/log/runlog.ts` (events). Agree those first, then build in parallel against fakes. Section 5 of Idea.md has the agent specs, the Auditor's gates and the mutant lifecycle.

## 10. Quick check that you are ready

```sh
node -v                 # v22.18+
tirion --version        # installed
omega doctor            # AI connection shows as connected
gh auth status          # logged in
git -C mutant-night status   # clean, .env not tracked
```

All green: pick your first file from the table above and start a Tirion session.
