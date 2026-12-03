/**
 * Assembles the Tauri updater manifest (`latest.json`) for a published release from the `.sig`
 * files the build jobs uploaded, so exactly one job writes the manifest. When every matrix job
 * read-modify-writes it instead, a build that finishes while another uploads drops that other
 * build's entries (v0.0.6 shipped with only `darwin-aarch64`).
 *
 * Only the target keys are written. The updater looks up `{os}-{arch}-{installer}` first and then
 * `{os}-{arch}`, so a complete set of target keys updates every bundle type.
 *
 * @adr ADR-0013.D4
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The bundle the updater downloads per platform id, named the way Tauri's bundler names it. */
export const UPDATER_ASSETS = {
  "darwin-aarch64": "bentobox_{version}_aarch64.app.tar.gz",
  "darwin-x86_64": "bentobox_{version}_x64.app.tar.gz",
  "linux-x86_64": "bentobox_{version}_amd64.AppImage",
  "windows-x86_64": "bentobox_{version}_x64-setup.exe",
} as const;

export interface ManifestInput {
  version: string;
  tag: string;
  repo: string;
  /** Directory holding `<asset>.sig` files downloaded from the release. */
  dir: string;
  notes?: string;
  pubDate?: string;
}

export interface Manifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
}

/**
 * Builds the manifest from the signatures on disk. Throws, naming every platform it could not
 * sign, rather than writing a manifest that silently updates only some platforms.
 */
export function buildManifest(input: ManifestInput): Manifest {
  const platforms: Manifest["platforms"] = {};
  const problems: string[] = [];
  for (const [platform, pattern] of Object.entries(UPDATER_ASSETS)) {
    const asset = pattern.replace("{version}", input.version);
    let signature = "";
    try {
      signature = readFileSync(join(input.dir, `${asset}.sig`), "utf8").trim();
    } catch {
      problems.push(`${platform}: ${asset}.sig is missing from the release`);
      continue;
    }
    if (!signature) {
      problems.push(`${platform}: ${asset}.sig is empty`);
      continue;
    }
    platforms[platform] = { signature, url: `https://github.com/${input.repo}/releases/download/${input.tag}/${asset}` };
  }
  if (problems.length > 0) throw new Error(`cannot build latest.json (${problems.join("; ")})`);
  return {
    version: input.version,
    notes: input.notes ?? "",
    pub_date: input.pubDate ?? new Date().toISOString(),
    platforms,
  };
}

function parseArgs(argv: string[]) {
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (!flag.startsWith("--")) throw new Error(`unexpected argument ${flag}`);
    const value = argv[++index];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    flags.set(flag.slice(2), value);
  }
  const required = ["version", "tag", "repo", "dir", "out"];
  const missing = required.filter((name) => !flags.get(name));
  if (missing.length > 0) throw new Error(`missing --${missing.join(", --")}`);
  return {
    version: flags.get("version")!,
    tag: flags.get("tag")!,
    repo: flags.get("repo")!,
    dir: flags.get("dir")!,
    out: flags.get("out")!,
    notes: flags.get("notes") ?? "",
    pubDate: flags.get("pub-date"),
  };
}

if (import.meta.main) {
  try {
    const { out, ...input } = parseArgs(process.argv.slice(2));
    const manifest = buildManifest(input);
    writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`wrote ${out} for ${manifest.version} with ${Object.keys(manifest.platforms).length} platforms`);
  } catch (error) {
    console.error(`::error::${(error as Error).message}`);
    process.exit(1);
  }
}
