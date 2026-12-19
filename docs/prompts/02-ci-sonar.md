# Task 02: GitHub Actions CI + SonarQube Cloud scan

Context: Task 01 added package.json (scripts `typecheck`, `test`, `coverage`), tsconfig.json, `src/version.ts` and `test/version.test.ts`. `npm run coverage` writes `coverage/lcov.info`. This task adds CI so every push and PR runs typecheck, tests with coverage and a SonarQube Cloud scan, giving us a computed quality gate. Spec: docs/Idea.md section 6 (SonarQube Cloud, CI). The GitHub secret `SONAR_TOKEN` already exists. SonarQube Automatic Analysis is off; analysis runs only from this CI.

Build:
1. `.github/workflows/ci.yml`:
   - `name: CI`. Triggers: `push` to `main`, and `pull_request` (types opened, synchronize, reopened).
   - Top-level `permissions: contents: read` (least privilege; no write permissions anywhere).
   - One job `build` on `ubuntu-latest` with these steps in order:
     1. `actions/checkout` pinned to full commit SHA `3d3c42e5aac5ba805825da76410c181273ba90b1` with a trailing comment `# v7.0.1`, and `with: fetch-depth: 0` (Sonar needs full history for new-code detection and blame).
     2. `actions/setup-node` pinned to `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` `# v7.2.0`, `with: node-version-file: .nvmrc` and `cache: npm`.
     3. `run: npm ci`
     4. `run: npm run typecheck`
     5. `run: npm run coverage`
     6. `SonarSource/sonarqube-scan-action` pinned to `df8fcbf68e4d0aa897a60b23717c13dec6bfe079` `# v9.0.0`, with `env: SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}`. Do not set `SONAR_HOST_URL` (the action defaults to sonarcloud.io, our EU region).
   - Every `uses:` must be pinned to the full 40-character SHA above, never a tag. Unpinned actions raise a SonarQube security hotspot that fails the gate.
2. `sonar-project.properties` at the repo root, exactly these keys:
   ```
   sonar.organization=aryamanraj2
   sonar.projectKey=aryamanraj2_mutant-night
   sonar.projectName=mutant-night
   sonar.sources=src
   sonar.tests=test
   sonar.javascript.lcov.reportPaths=coverage/lcov.info
   sonar.sourceEncoding=UTF-8
   ```
   `bin` is not in `sonar.sources` yet because the folder does not exist and the scanner fails on missing folders. A later task adds it.

Interfaces you must match: script names from package.json: `npm run typecheck`, `npm run coverage`. Coverage output path: `coverage/lcov.info`.

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync). The token is referenced only as `${{ secrets.SONAR_TOKEN }}`.
- Keep the SonarQube checks passing (Vortex is on). Fix what your edits introduce.
- Do not run git add, git commit or git push. Leave all changes uncommitted in the working tree; the orchestrator reviews and commits.

Do not change any other file. No new npm dependencies.

Done when:
- Exactly two new files exist: `.github/workflows/ci.yml` and `sonar-project.properties`. `git status --short` shows only those two as untracked.
- Every `uses:` line in ci.yml contains a 40-character SHA.
- `npm run typecheck` and `npm run coverage` still pass locally.

Verify (run and paste output):
- git status --short
- cat .github/workflows/ci.yml
- cat sonar-project.properties
- grep -n "uses:" .github/workflows/ci.yml
- npm run typecheck
- npm run coverage

Commit message (orchestrator uses it; do not commit yourself): ci: add GitHub Actions with coverage and SonarQube Cloud scan

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
