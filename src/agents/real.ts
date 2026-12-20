import { statSync } from "node:fs";
import path from "node:path";

import type { RunLog } from "../log/runlog.ts";
import type { Store } from "../store/db.ts";
import type { UnitAgents } from "../workflow/night.ts";
import { runGates } from "./auditor.ts";
import type { AuditorDeps } from "./auditor.ts";
import { hunt } from "./hunter.ts";
import type { HunterDeps } from "./hunter.ts";

const HUNTER_BACKOFF = { baseMs: 30_000, capMs: 900_000, maxRetries: 10 };
const DEFAULT_TIRION_TIMEOUT_SEC = 600;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_TEST_TIMEOUT_MS = 300_000;

export interface RealConfig {
  targetDir: string; // TARGET_DIR, required, absolute path to an existing directory
  repo: string; // TARGET_REPO, required, "owner/name"
  file: string; // TARGET_FILE, required, e.g. "lib/scan.js"
  testCommand: string[]; // TARGET_TEST_COMMAND, required, split on whitespace
  strykerCommand?: string[]; // STRYKER_COMMAND, optional, split on whitespace
  worktreesDir: string; // NIGHT_WORKTREES_DIR, default <runsDir>/worktrees
  tirion: string[]; // TIRION_COMMAND, default "tirion"
  providerProfile?: string; // TIRION_PROVIDER_PROFILE
  baseModel?: string; // TIRION_BASE_MODEL
  tirionTimeoutSec: number; // TIRION_TIMEOUT_SEC, default 600
  maxAttempts: number; // HUNT_MAX_ATTEMPTS, default 3
  testTimeoutMs: number; // AUDIT_TEST_TIMEOUT_MS, default 300000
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

/** Returns the config, or a list of problems (each names the env var). Pure function. */
export function realConfigFromEnv(
  env: NodeJS.ProcessEnv,
  runsDir: string,
): { ok: true; config: RealConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const strykerValue = present(env, "STRYKER_COMMAND");
  const tirionValue = present(env, "TIRION_COMMAND");
  const config: RealConfig = {
    targetDir: targetDirFrom(env, errors),
    repo: requiredString(env, "TARGET_REPO", errors),
    file: requiredString(env, "TARGET_FILE", errors),
    testCommand: requiredWords(env, "TARGET_TEST_COMMAND", errors),
    strykerCommand: strykerValue === undefined ? undefined : splitWords(strykerValue),
    worktreesDir: present(env, "NIGHT_WORKTREES_DIR") ?? path.join(runsDir, "worktrees"),
    tirion: tirionValue === undefined ? ["tirion"] : splitWords(tirionValue),
    providerProfile: present(env, "TIRION_PROVIDER_PROFILE"),
    baseModel: present(env, "TIRION_BASE_MODEL"),
    tirionTimeoutSec: positiveInt(env, "TIRION_TIMEOUT_SEC", DEFAULT_TIRION_TIMEOUT_SEC, errors),
    maxAttempts: positiveInt(env, "HUNT_MAX_ATTEMPTS", DEFAULT_MAX_ATTEMPTS, errors),
    testTimeoutMs: positiveInt(env, "AUDIT_TEST_TIMEOUT_MS", DEFAULT_TEST_TIMEOUT_MS, errors),
  };
  if (config.repo !== "" && !/^[^/\s]+\/[^/\s]+$/.test(config.repo)) {
    errors.push(`TARGET_REPO must look like owner/name, got "${config.repo}"`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, config };
}

/** The Hunter and Auditor dependencies, built from the config. */
export function realAgents(store: Store, log: RunLog, config: RealConfig): UnitAgents {
  const hunterDeps: HunterDeps = {
    store,
    log,
    repoDir: config.targetDir,
    worktreesDir: config.worktreesDir,
    tirion: config.tirion,
    testCommand: config.testCommand.join(" "),
    timeoutSec: config.tirionTimeoutSec,
    maxAttempts: config.maxAttempts,
    backoff: HUNTER_BACKOFF,
    providerProfile: config.providerProfile,
    baseModel: config.baseModel,
  };
  const auditorDeps: AuditorDeps = {
    store,
    log,
    repoDir: config.targetDir,
    worktreesDir: config.worktreesDir,
    testCommand: config.testCommand,
    testTimeoutMs: config.testTimeoutMs,
  };
  return {
    hunt: (key) => hunt(hunterDeps, key),
    audit: (key) => runGates(auditorDeps, key),
  };
}
