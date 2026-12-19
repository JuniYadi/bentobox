const REPO_URL = "https://github.com/JuniYadi/bentobox";
const RAW_REPO_URL = "https://raw.githubusercontent.com/JuniYadi/bentobox";

/** @adr ADR-0013.D6 */
export const FULL_CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;

/** @adr ADR-0013.D6 */
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

/** @adr ADR-0013.D6 */
export function compareUrl(currentVersion: string, newVersion: string): string {
  const from = normalizeVersion(currentVersion);
  const to = normalizeVersion(newVersion);
  return `${REPO_URL}/compare/v${from}...v${to}`;
}

/** @adr ADR-0013.D6 */
export function rawChangelogUrl(ref: string): string {
  return `${RAW_REPO_URL}/${encodeURIComponent(ref)}/CHANGELOG.md`;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(input: string): ParsedSemver | null {
  const match = normalizeVersion(input).match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** @adr ADR-0013.D6 */
export function compareSemver(a: string, b: string): number | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      const diff = Number(idA) - Number(idB);
      if (diff !== 0) return diff;
    } else if (numA !== numB) {
      return numA ? -1 : 1;
    } else if (idA !== idB) {
      return idA < idB ? -1 : 1;
    }
  }
  return 0;
}

export interface ChangelogSection {
  version: string;
  body: string;
}

/** @adr ADR-0013.D6 */
export function parseChangelogSections(markdown: string): ChangelogSection[] {
  const heading = /^## \[([^\]]+)\].*$/gm;
  const matches = Array.from(markdown.matchAll(heading));
  if (matches.length === 0) return [];
  return matches.map((match, index) => {
    const start = match.index ?? 0;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? markdown.length) : markdown.length;
    return {
      version: normalizeVersion(match[1]),
      body: markdown.slice(start, end).trim(),
    };
  });
}

export interface ChangelogRange {
  markdown: string;
  versions: string[];
}

/**
 * Extracts all changelog sections strictly newer than `currentVersion` and up to `newVersion`
 * (inclusive), preserving the document's newest-first order.
 * @adr ADR-0013.D6
 */
export function extractChangelogBetween(markdown: string, currentVersion: string, newVersion: string): ChangelogRange | null {
  if (!parseSemver(currentVersion) || !parseSemver(newVersion)) return null;
  const sections = parseChangelogSections(markdown).filter((section) => {
    const afterCurrent = compareSemver(section.version, currentVersion);
    const upToNew = compareSemver(section.version, newVersion);
    return afterCurrent !== null && upToNew !== null && afterCurrent > 0 && upToNew <= 0;
  });
  if (sections.length === 0) return null;
  return {
    markdown: sections.map((section) => section.body).join("\n\n"),
    versions: sections.map((section) => section.version),
  };
}

/**
 * Fetches CHANGELOG.md for the target release tag, falling back to `main` if the tag file
 * cannot be loaded. Throws only if both requests fail.
 * @adr ADR-0013.D6
 */
export async function fetchChangelog(targetVersion?: string, signal?: AbortSignal): Promise<string> {
  const refs = targetVersion ? [`v${normalizeVersion(targetVersion)}`, "main"] : ["main"];
  let lastError: unknown = null;
  for (const ref of refs) {
    try {
      const response = await fetch(rawChangelogUrl(ref), { signal });
      if (!response.ok) {
        lastError = new Error(`Failed to fetch CHANGELOG.md (${response.status})`);
        continue;
      }
      const text = await response.text();
      if (text.trim().length > 0) return text;
      lastError = new Error("CHANGELOG.md is empty");
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Failed to load CHANGELOG.md");
}
