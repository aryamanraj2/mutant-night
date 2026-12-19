import pkg from "../package.json" with { type: "json" };

export const VERSION: string = pkg.version;

export function versionString(): string {
  return `mutant-night v${VERSION} (node ${process.versions.node})`;
}
