// @adr ADR-0013.D1
// Bumps the app version in package.json, src-tauri/tauri.conf.json and
// src-tauri/Cargo.toml (the three files release.yml verifies), then regenerates
// CHANGELOG.md.  Usage: bun run bump 0.1.1
import { readFileSync, writeFileSync } from "node:fs";
import { generate } from "./changelog";

const version = process.argv[2]?.replace(/^v/, "");
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error("usage: bun run bump <x.y.z>");
  process.exit(1);
}

function rewrite(path: string, re: RegExp) {
  const src = readFileSync(path, "utf8");
  if (!re.test(src)) throw new Error(`no version field found in ${path}`);
  writeFileSync(path, src.replace(re, `$1${version}$2`));
}

rewrite("package.json", /^(  "version": ")[^"]*(",)/m);
rewrite("src-tauri/tauri.conf.json", /^(  "version": ")[^"]*(",)/m);
rewrite("src-tauri/Cargo.toml", /^(version = ")[^"]*(")/m);

writeFileSync("CHANGELOG.md", generate());
console.log(`Bumped to ${version}; CHANGELOG.md regenerated.
Remember: refresh src-tauri/Cargo.lock (cargo check), commit, tag v${version}.`);
