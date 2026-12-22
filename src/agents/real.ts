import { statSync } from "node:fs";
import path from "node:path";

import type { RunLog } from "../log/runlog.ts";
import type { Store } from "../store/db.ts";
import { branchFor, ensureWorktree, diffPatch, git } from "../git/worktree.ts";
import type { UnitAgents } from "../workflow/night.ts";
import { coachInput, tirionCoachProvider } from "./coach.ts";
import type { CoachDeps } from "./coach.ts";
import { audit } from "./gate6.ts";
import type { Gate6Deps } from "./gate6.ts";
import { hunt } from "./hunter.ts";
import type { HunterDeps } from "./hunter.ts";
import { lessonsFor } from "./lessons.ts";
import type { LessonDeps } from "./lessons.ts";
import { createTirionRunner } from "./tirion-runner.ts";

const HUNTER_BACKOFF = { baseMs: 30_000, capMs: 900_000, maxRetries: 10 };
const DEFAULT_TIRION_TIMEOUT_SEC = 600;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_MAX_SEND_BACKS = 2;
const LIMIT_MAX_SEND_BACKS = 5;
const DEFAULT_TEST_TIMEOUT_MS = 300_000;
const DEFAULT_POLL_INTERVAL_MS = 20_000;
const DEFAULT_POLL_TIMEOUT_MS = 900_000;

export interface RealConfig {
  targetDir: string; // TARGET_DIR, required, absolute path to an existing directory
  repo: string; // TARGET_REPO, required, "owner/name"
  file: string; // TARGET_FILE, required, e.g. "lib/scan.js"
  testCommand: string[]; // TARGET_TEST_COMMAND, required, split on whitespace
  strykerCommand?: string[]; // STRYKER_COMMAND, optional, split on whitespace
  runsDir: string; // the runsDir argument of realConfigFromEnv (NIGHT_RUNS_DIR); holds the Tirion pidfile and session store
  worktreesDir: string; // NIGHT_WORKTREES_DIR, default <runsDir>/worktrees
  tirion: string[]; // TIRION_COMMAND, default "tirion"
  providerProfile?: string; // TIRION_PROVIDER_PROFILE
  baseModel?: string; // TIRION_BASE_MODEL
  tirionTimeoutSec: number; // TIRION_TIMEOUT_SEC, default 600
  maxAttempts: number; // HUNT_MAX_ATTEMPTS, default 3
  maxSendBacks: number; // HUNT_MAX_SEND_BACKS, 0 to 5, default 2
  testTimeoutMs: number; // AUDIT_TEST_TIMEOUT_MS, default 300000
  baseBranch: string; // TARGET_BASE_BRANCH, required, e.g. "master"
  sonarProjectKey: string; // TARGET_SONAR_PROJECT_KEY, required, e.g. "aryamanraj2_picomatch"
  sonarToken: string; // SONAR_TOKEN, required; never printed, logged or put in an error message
  sonarUrl?: string; // SONAR_URL, optional (unset: gate6's default https://sonarcloud.io)
  gh: string[]; // GH_COMMAND, default "gh", split on whitespace
  pollIntervalMs: number; // GATE6_POLL_INTERVAL_MS, default 20000
  pollTimeoutMs: number; // GATE6_TIMEOUT_MS, default 900000
  autoMerge: boolean; // AUTO_MERGE, "1" is on; unset or "0" is off
  coach: boolean; // COACH, "1" is on; unset or "0" is off
}

function present(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function splitWords(value: string): string[] {
  return value.split(/\s+/).filter((word) => word !== "");
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function requiredString(env: NodeJS.ProcessEnv, name: string, errors: string[]): string {
  const value = present(env, name);
  if (value === undefined) {
    errors.push(`${name} is required`);
    return "";
  }
  return value;
}

function requiredWords(env: NodeJS.ProcessEnv, name: string, errors: string[]): string[] {
  const value = requiredString(env, name, errors);
  return splitWords(value);
}

function targetDirFrom(env: NodeJS.ProcessEnv, errors: string[]): string {
  const value = requiredString(env, "TARGET_DIR", errors);
  if (value === "") {
    return value;
  }
  if (!path.isAbsolute(value)) {
    errors.push("TARGET_DIR must be an absolute path");
  } else if (!isDirectory(value)) {
    errors.push("TARGET_DIR must be an existing directory");
  }
  return value;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number, errors: string[]): number {
  const value = present(env, name);
  if (value === undefined) {
    return fallback;
  }
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1) {
    errors.push(`${name} must be a positive integer, got "${value}"`);
    return fallback;
  }
  return n;
}

function sendBackLimit(env: NodeJS.ProcessEnv, errors: string[]): number {
  const value = present(env, "HUNT_MAX_SEND_BACKS");
  if (value === undefined) {
    return DEFAULT_MAX_SEND_BACKS;
  }
  if (!/^\d+$/.test(value) || Number(value) > LIMIT_MAX_SEND_BACKS) {
    errors.push(`HUNT_MAX_SEND_BACKS must be an integer from 0 to ${LIMIT_MAX_SEND_BACKS}, got "${value}"`);
    return DEFAULT_MAX_SEND_BACKS;
  }
  return Number(value);
}

function onOffFlag(env: NodeJS.ProcessEnv, name: string, errors: string[]): boolean {
  const value = present(env, name);
  if (value !== undefined && value !== "0" && value !== "1") {
    errors.push(`${name} must be 1 or 0, got "${value}"`);
  }
  return value === "1";
}

/** Returns the config, or a list of problems (each names the env var). Pure function. */
export function realConfigFromEnv(
  env: NodeJS.ProcessEnv,
  runsDir: string,
): { ok: true; config: RealConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const strykerValue = present(env, "STRYKER_COMMAND");
  const tirionValue = present(env, "TIRION_COMMAND");
  const ghValue = present(env, "GH_COMMAND");
  const config: RealConfig = {
    targetDir: targetDirFrom(env, errors),
    repo: requiredString(env, "TARGET_REPO", errors),
    file: requiredString(env, "TARGET_FILE", errors),
    testCommand: requiredWords(env, "TARGET_TEST_COMMAND", errors),
    strykerCommand: strykerValue === undefined ? undefined : splitWords(strykerValue),
    // Absolute: git runs in the target repository, where a relative path would land.
    runsDir: path.resolve(runsDir),
    worktreesDir: path.resolve(present(env, "NIGHT_WORKTREES_DIR") ?? path.join(runsDir, "worktrees")),
    tirion: tirionValue === undefined ? ["tirion"] : splitWords(tirionValue),
    providerProfile: present(env, "TIRION_PROVIDER_PROFILE"),
    baseModel: present(env, "TIRION_BASE_MODEL"),
    tirionTimeoutSec: positiveInt(env, "TIRION_TIMEOUT_SEC", DEFAULT_TIRION_TIMEOUT_SEC, errors),
    maxAttempts: positiveInt(env, "HUNT_MAX_ATTEMPTS", DEFAULT_MAX_ATTEMPTS, errors),
    maxSendBacks: sendBackLimit(env, errors),
    testTimeoutMs: positiveInt(env, "AUDIT_TEST_TIMEOUT_MS", DEFAULT_TEST_TIMEOUT_MS, errors),
    baseBranch: requiredString(env, "TARGET_BASE_BRANCH", errors),
    sonarProjectKey: requiredString(env, "TARGET_SONAR_PROJECT_KEY", errors),
    sonarToken: requiredString(env, "SONAR_TOKEN", errors),
    sonarUrl: present(env, "SONAR_URL"),
    gh: ghValue === undefined ? ["gh"] : splitWords(ghValue),
    pollIntervalMs: positiveInt(env, "GATE6_POLL_INTERVAL_MS", DEFAULT_POLL_INTERVAL_MS, errors),
    pollTimeoutMs: positiveInt(env, "GATE6_TIMEOUT_MS", DEFAULT_POLL_TIMEOUT_MS, errors),
    autoMerge: onOffFlag(env, "AUTO_MERGE", errors),
    coach: onOffFlag(env, "COACH", errors),
  };
  if (config.repo !== "" && !/^[^/\s]+\/[^/\s]+$/.test(config.repo)) {
    errors.push(`TARGET_REPO must look like owner/name, got "${config.repo}"`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, config };
}

/** The Coach shares the Hunter's runner, so either one finds a Tirion the other's crew left running. */
function coachMember(hunter: HunterDeps, runsDir: string): NonNullable<UnitAgents["coach"]> {
  const deps: CoachDeps = {
    log: hunter.log,
    runner: hunter.runner,
    tirion: hunter.tirion,
    workDir: path.join(runsDir, "coach"),
    providerProfile: hunter.providerProfile,
    baseModel: hunter.baseModel,
  };
  const lessonDeps: LessonDeps = {
    store: hunter.store,
    log: hunter.log,
    dbPath: path.join(runsDir, "lessons.db"),
    acceptedDiff: (m) => git(hunter.repoDir, ["diff", m.commit, `refs/heads/${branchFor(m.key)}`]),
  };
  return {
    provider: (key) => tirionCoachProvider(deps, key),
    input: async (key) => {
      const m = hunter.store.get(key);
      if (m === undefined) {
        throw new Error(`unknown mutant: ${key}`);
      }
      const wt = await ensureWorktree(hunter.repoDir, hunter.worktreesDir, key, m.commit, false);
      // From the commit: a working tree copy may have the mutant applied.
      const source = await git(hunter.repoDir, ["show", `${m.commit}:${m.file}`]);
      const rejected = await diffPatch(wt);
      return coachInput(m, m.reason ?? "", rejected, source, await lessonsFor(lessonDeps, m));
    },
  };
}

/** The Hunter and Auditor dependencies, built from the config. */
export function realAgents(store: Store, log: RunLog, config: RealConfig): UnitAgents {
  const hunterDeps: HunterDeps = {
    store,
    log,
    repoDir: config.targetDir,
    worktreesDir: config.worktreesDir,
    tirion: config.tirion,
    runner: createTirionRunner({ runsDir: config.runsDir }),
    testCommand: config.testCommand.join(" "),
    timeoutSec: config.tirionTimeoutSec,
    maxAttempts: config.maxAttempts,
    backoff: HUNTER_BACKOFF,
    providerProfile: config.providerProfile,
    baseModel: config.baseModel,
    ownFile: config.autoMerge,
  };
  const gate6Deps: Gate6Deps = {
    store,
    log,
    repoDir: config.targetDir,
    worktreesDir: config.worktreesDir,
    testCommand: config.testCommand,
    testTimeoutMs: config.testTimeoutMs,
    maxSendBacks: config.maxSendBacks,
    githubRepo: config.repo,
    baseBranch: config.baseBranch,
    gh: config.gh,
    sonar: { projectKey: config.sonarProjectKey, token: config.sonarToken, baseUrl: config.sonarUrl },
    poll: { intervalMs: config.pollIntervalMs, timeoutMs: config.pollTimeoutMs },
    autoMerge: config.autoMerge,
    ownFile: config.autoMerge,
  };
  return {
    hunt: (key, brief) => hunt(hunterDeps, key, brief),
    audit: (key) => audit(gate6Deps, key),
    ...(config.coach ? { coach: coachMember(hunterDeps, config.runsDir) } : {}),
  };
}
