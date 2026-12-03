import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);

const VERSION = "0.0.7";
const TAG = "v0.0.7";
const REPO = "Juniyadi/bentobox";

/** The four bundles tauri-action signs and uploads for a release. */
const BUNDLES = {
  "darwin-aarch64": `bentobox_${VERSION}_aarch64.app.tar.gz`,
  "darwin-x86_64": `bentobox_${VERSION}_x64.app.tar.gz`,
  "linux-x86_64": `bentobox_${VERSION}_amd64.AppImage`,
  "windows-x86_64": `bentobox_${VERSION}_x64-setup.exe`,
} as const;

/** Writes the `.sig` files a release carries; a value of `null` leaves that bundle unsigned. */
function signatures(values: Record<string, string | null>) {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  for (const [platform, signature] of Object.entries(values)) {
    if (signature !== null) writeFileSync(join(dir, `${BUNDLES[platform as keyof typeof BUNDLES]}.sig`), signature);
  }
  return dir;
}

const signed = Object.fromEntries(Object.keys(BUNDLES).map((platform) => [platform, `signature-of-${platform}\n`]));

function assemble(dir: string) {
  const out = join(dir, "latest.json");
  const result = Bun.spawnSync(
    [
      "bun",
      new URL("scripts/latest-json.ts", root).pathname,
      "--version", VERSION,
      "--tag", TAG,
      "--repo", REPO,
      "--dir", dir,
      "--notes", "Release notes\nsecond line",
      "--pub-date", "2026-12-03T14:23:26Z",
      "--out", out,
    ],
    { cwd: new URL(root).pathname, env: { PATH: process.env.PATH ?? "" } },
  );
  return { exitCode: result.exitCode, output: result.stdout.toString() + result.stderr.toString(), manifest: existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : undefined };
}

describe("[ADR-0013.D4] latest.json assembly", () => {
  test("writes one signed entry per platform, pointing at the asset on that release", () => {
    const { exitCode, manifest } = assemble(signatures(signed));
    expect(exitCode).toBe(0);
    expect(manifest.version).toBe(VERSION);
    expect(manifest.pub_date).toBe("2026-12-03T14:23:26Z");
    expect(manifest.notes).toBe("Release notes\nsecond line");
    expect(Object.keys(manifest.platforms).sort()).toEqual(Object.keys(BUNDLES).sort());
    for (const [platform, asset] of Object.entries(BUNDLES)) {
      expect(manifest.platforms[platform]).toEqual({
        signature: `signature-of-${platform}`,
        url: `https://github.com/${REPO}/releases/download/${TAG}/${asset}`,
      });
    }
  });

  test("fails, naming every unsigned platform, instead of uploading a manifest that updates only some platforms", () => {
    const { exitCode, output, manifest } = assemble(signatures({ ...signed, "windows-x86_64": null, "darwin-x86_64": null }));
    expect(exitCode).toBe(1);
    expect(output).toContain(`${BUNDLES["windows-x86_64"]}.sig is missing`);
    expect(output).toContain(`${BUNDLES["darwin-x86_64"]}.sig is missing`);
    expect(manifest).toBeUndefined();
  });

  test("treats an empty signature as missing, so no unverifiable entry is written", () => {
    const { exitCode, output } = assemble(signatures({ ...signed, "linux-x86_64": "  \n" }));
    expect(exitCode).toBe(1);
    expect(output).toContain(`${BUNDLES["linux-x86_64"]}.sig is empty`);
  });
});
