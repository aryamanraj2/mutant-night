# Task 22: SonarQube Cloud scan from GitHub Actions on the picomatch fork

Context: You are in a clone of our fork `aryamanraj2/picomatch`, not in the Mutant Night repo. Gate 6 of the Auditor waits for the SonarQube Cloud quality gate on every PR the crew opens here. Until now SonarQube Cloud's Automatic Analysis did that scan. It has been degraded since Dec 22 morning and is now switched off for this project. The scan moves to GitHub Actions. The repository secret `SONAR_TOKEN` is already set.

Build:
1. `.github/workflows/sonar.yml`, name `SonarQube Cloud`:
   - Triggers: `push` to `master`; `pull_request` with types opened, synchronize, reopened.
   - `permissions: contents: read`.
   - `concurrency`: group `sonar-${{ github.event.pull_request.number || github.ref }}`, `cancel-in-progress: true`.
   - One job `scan` on `ubuntu-latest`, `timeout-minutes: 10`, with exactly two steps:
     a. `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1` with `fetch-depth: 0`
     b. `SonarSource/sonarqube-scan-action@df8fcbf68e4d0aa897a60b23717c13dec6bfe079 # v9.0.0` with env `SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}` and `args` (a folded block, one -D per line):
        `-Dsonar.organization=aryamanraj2`
        `-Dsonar.projectKey=aryamanraj2_picomatch`
        `-Dsonar.sources=lib,index.js,posix.js`
        `-Dsonar.tests=test`
        `-Dsonar.sourceEncoding=UTF-8`
   - No npm install and no test run: gates 3 to 5 already run the suite, and the scan must stay fast.
   - A short comment at the top saying why this file exists (gate 6 of Mutant Night waits for this scan).

Constraints:
- Create only `.github/workflows/sonar.yml`. Do not touch `test.yml`, `package.json`, source or tests. No sonar-project.properties.
- Do not add any setting that excludes files, ignores issues, or changes the quality gate.
- No secrets in the file. Do not use the network from the shell.
- Do not run git add, git commit or git push. Leave the change uncommitted; the orchestrator reviews and commits.

Verify (run and paste output):
- git status --short
- cat .github/workflows/sonar.yml

Commit message (orchestrator uses it; do not commit yourself): ci: SonarQube Cloud scan from GitHub Actions

Plan first, show the plan in 3 to 5 lines, then build.

Report back with: (1) what you built, (2) files created or changed, (3) full output of the verify commands, (4) anything you were unsure about.
