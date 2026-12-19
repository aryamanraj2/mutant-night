# Task 01: project scaffold (package.json, tsconfig, tests, coverage)

Context: The repo has only docs, README, LICENSE, .gitignore, .env.example and .nvmrc (`22`). No code yet. This task creates the Node/TypeScript skeleton so every later task has typecheck, tests and coverage to run, and so CI (task 02) has a `coverage/lcov.info` to send to SonarQube. Spec: docs/Idea.md section 6 (Tech decisions) and section 7 (Repo layout).

Build:
1. `package.json`:
   - `"name": "mutant-night"`, `"version": "0.1.0"`, `"private": true`, `"type": "module"`, `"license": "MIT"`.
   - `"engines": { "node": ">=22.18" }`.
   - `"scripts"`:
     - `"typecheck": "tsc --noEmit"`
     - `"test": "node --test \"test/**/*.test.ts\""`
     - `"coverage": "c8 --all --include=src --include=bin --reporter=text --reporter=lcov --check-coverage --lines 80 --branches 80 --functions 80 node --test \"test/**/*.test.ts\""`
   - `"dependencies"` pinned exactly (no ^ or ~): `"@future-agi/omega-core": "1.4.0"`, `"@future-agi/omega-sdk": "1.4.0"`, `"@future-agi/omega-memory": "1.4.0"`.
   - `"devDependencies"`: `c8` (^12), `typescript` (^6.0.3, do NOT use 7.x), `@types/node` (^22).
   - Install with `npm install` so `package-lock.json` is generated and committed.
2. `tsconfig.json`:
   - `compilerOptions`: `"target": "ES2023"`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"strict": true`, `"noEmit": true`, `"erasableSyntaxOnly": true`, `"allowImportingTsExtensions": true`, `"verbatimModuleSyntax": true`, `"skipLibCheck": true`, `"types": ["node"]`.
   - `"include": ["src", "bin", "test"]`.
3. `src/version.ts`: `export const VERSION: string` read from package.json (use `import pkg from "../package.json" with { type: "json" }` and add `"resolveJsonModule": true` to tsconfig, or read it with `node:fs`; you decide, constrained by: no build step and typecheck must pass). Also `export function versionString(): string` returning `mutant-night v<VERSION> (node <process.versions.node>)`.
4. `test/version.test.ts`: asserts `VERSION` matches `/^\d+\.\d+\.\d+$/` and equals package.json's version, and `versionString()` contains both the version and `process.versions.node`.
5. `.gitignore`: already ignores `node_modules/` and `coverage/`. Do not change it unless something new must be ignored.

Interfaces you must match: none yet (first code in the repo).

Constraints:
- TypeScript with erasable syntax only (no enum, namespace, parameter properties). Runs directly on Node 22.18+ type stripping; no build step. Relative imports include the .ts extension.
- Omega packages come from npm as @future-agi/omega-core, @future-agi/omega-sdk, @future-agi/omega-memory (1.4.0). Never import or install anything from @omega/*. Omega docs show @omega/core; translate to @future-agi/omega-core.
- Tests use node:test and node:assert. Every new module ships with tests; coverage on new code must stay at or above 80%.
- No secrets in code. Config comes from process.env (keep .env.example in sync).
- Keep the SonarQube checks passing (Vortex is on). Fix what your edits introduce.
- Commit with the message given below. Never add Co-Authored-By trailers.

Do not create anything else: no CI workflow, no sonar-project.properties, no other src files. Those are later tasks.

Done when:
- `npm run typecheck` exits 0.
- `npm test` runs 1 test file and passes.
- `npm run coverage` passes the 80% thresholds and writes `coverage/lcov.info`.
- `git status` after commit is clean; `coverage/` and `node_modules/` are not committed; `package-lock.json` is committed.
- `npm ls --all 2>/dev/null | grep "@omega/"` prints nothing.

Verify (run and paste output):
- node -v
- npm run typecheck
- npm test
- npm run coverage
- ls coverage/lcov.info
- git log -1 --format=%B
- git show --stat HEAD

Commit message: chore: scaffold package.json, tsconfig, node:test and c8 coverage

Plan first, show the plan in 5 to 10 lines, then build.

Report back with: (1) what you built in 3 to 6 lines, (2) files created or changed, (3) full output of the verify commands, (4) SonarQube/Vortex issues found and how you fixed them, (5) anything you were unsure about.
