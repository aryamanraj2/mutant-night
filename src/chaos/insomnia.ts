export interface ChaosConfig {
  minMs: number;
  maxMs: number;
  seed: number;
}

const MS_PER_MINUTE = 60_000;
const DEFAULT_MIN_MINUTES = 5;
const DEFAULT_MAX_MINUTES = 25;

function parseMinutes(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  errors: string[],
): number {
  const raw = env[name];
  const minutes = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    errors.push(`${name} must be a number of minutes greater than 0 (got "${raw}")`);
  }
  return minutes;
}

function parseSeed(env: NodeJS.ProcessEnv, errors: string[]): number {
  const raw = env.CHAOS_SEED;
  const seed = raw === undefined ? Date.now() : Number(raw);
  if (raw === "" || !Number.isSafeInteger(seed)) {
    errors.push(`CHAOS_SEED must be an integer (got "${raw}")`);
  }
  return seed;
}

/** CHAOS_MIN_MINUTES (default 5), CHAOS_MAX_MINUTES (default 25), CHAOS_SEED (default: Date.now()). Errors name the var. min must be > 0 and <= max. */
export function chaosConfigFromEnv(env: NodeJS.ProcessEnv): { config: ChaosConfig } | { errors: string[] } {
  const errors: string[] = [];
  const min = parseMinutes(env, "CHAOS_MIN_MINUTES", DEFAULT_MIN_MINUTES, errors);
  const max = parseMinutes(env, "CHAOS_MAX_MINUTES", DEFAULT_MAX_MINUTES, errors);
  const seed = parseSeed(env, errors);
  if (errors.length === 0 && min > max) {
    errors.push(`CHAOS_MIN_MINUTES (${min}) must not be greater than CHAOS_MAX_MINUTES (${max})`);
  }
  if (errors.length > 0) {
    return { errors };
  }
  return {
    config: {
      minMs: Math.max(1, Math.round(min * MS_PER_MINUTE)),
      maxMs: Math.max(1, Math.round(max * MS_PER_MINUTE)),
      seed,
    },
  };
}

/** Deterministic PRNG (mulberry32) from the seed; returns numbers in [0, 1). */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number of ms in [minMs, maxMs]. */
export function nextDelayMs(random: () => number, config: ChaosConfig): number {
  return config.minMs + Math.floor(random() * (config.maxMs - config.minMs + 1));
}
