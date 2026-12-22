/** Our own credentials: programs we did not write (Tirion, Stryker, the target's tests) have no use for them. */
const DENIED = ["SONAR_TOKEN", "DISCORD_WEBHOOK_URL", "FI_API_KEY", "FI_SECRET_KEY", "GITHUB_TOKEN", "GH_TOKEN"];

/** A copy of `env` without our credentials. A deny list: Tirion needs PATH, HOME and its provider's own variables. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const copy = { ...env };
  for (const name of DENIED) {
    delete copy[name];
  }
  return copy;
}
