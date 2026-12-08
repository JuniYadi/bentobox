// @adr ADR-0013.D1
// Generates CHANGELOG.md from git tags and Conventional Commit subjects.
//   bun scripts/changelog.ts            # rewrite CHANGELOG.md
//   bun scripts/changelog.ts --check    # exit 1 if CHANGELOG.md is stale
// Commits after the newest `v*` tag are listed under the version in package.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export type Commit = { subject: string; hash: string };
export type Release = { version: string; date: string; commits: Commit[] };

const SECTIONS: [string, string][] = [
  ["feat", "Features"],
  ["fix", "Bug Fixes"],
  ["perf", "Performance"],
  ["refactor", "Refactoring"],
  ["docs", "Documentation"],
  ["test", "Tests"],
  ["chore", "Chores"],
];
const REPO_URL = "https://github.com/JuniYadi/bentobox";
const SKIP = /bump (app )?version|^Merge /i;

/** Turn `feat(ADR-0070.D1,ADR-0070.D2): text (#100)` into a Markdown bullet. */
export function formatCommit(c: Commit): { type: string; line: string } | null {
  if (SKIP.test(c.subject)) return null;
  const m = c.subject.match(/^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/);
  if (!m) return { type: "chore", line: c.subject };
  const [, type, scope = "", rest] = m;
  const adrs = [...new Set(scope.split(/,\s*/).map((s) => s.replace(/\.D\d+$/, "").trim()))]
    .filter((s) => s && s !== "no-adr");
  let text = rest;
  const pr = text.match(/\s*\(#(\d+)\)$/);
  if (pr) text = text.slice(0, pr.index);
  const refs = [
    adrs.length ? `**${adrs.join(", ")}**: ` : "",
  ].join("");
  const link = pr ? ` ([#${pr[1]}](${REPO_URL}/pull/${pr[1]}))` : ` (${c.hash})`;
  return { type, line: `- ${refs}${text}${link}` };
}

export function renderRelease(r: Release): string {
  const groups = new Map<string, string[]>();
  for (const c of r.commits) {
    const f = formatCommit(c);
    if (!f) continue;
    const key = SECTIONS.some(([t]) => t === f.type) ? f.type : "chore";
    groups.set(key, [...(groups.get(key) ?? []), f.line]);
  }
  let out = `## [${r.version}] - ${r.date}\n`;
  for (const [t, title] of SECTIONS) {
    const lines = groups.get(t);
    if (lines) out += `\n### ${title}\n\n${lines.join("\n")}\n`;
  }
  if (!groups.size) out += "\nNo notable changes.\n";
  return out;
}

export function renderChangelog(releases: Release[]): string {
  const head =
    "# Changelog\n\nAll notable changes to BentoBox are documented here. This file is generated from\n" +
    "Conventional Commits by `scripts/changelog.ts` (run automatically by `bun run bump`); do not edit by hand.\n";
  return [head, ...releases.map(renderRelease)].join("\n") + "\n";
}

function git(...args: string[]): string {
  const p = Bun.spawnSync(["git", ...args]);
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr}`);
  return p.stdout.toString().trim();
}

function commitsBetween(from: string | null, to: string): Commit[] {
  const range = from ? `${from}..${to}` : to;
  const out = git("log", "--first-parent", "--format=%h%x09%s", range);
  return out
    ? out.split("\n").map((l) => {
        const [hash, ...s] = l.split("\t");
        return { hash, subject: s.join("\t") };
      })
    : [];
}

export function collectReleases(version: string): Release[] {
  const tags = git("tag", "--list", "v*", "--sort=version:refname").split("\n").filter(Boolean);
  const releases: Release[] = [];
  tags.forEach((tag, i) => {
    releases.push({
      version: tag.slice(1),
      date: git("log", "-1", "--format=%cs", tag),
      commits: commitsBetween(tags[i - 1] ?? null, tag),
    });
  });
  const last = tags.at(-1) ?? null;
  if (last !== `v${version}`) {
    releases.push({
      version,
      date: git("log", "-1", "--format=%cs", "HEAD"),
      commits: commitsBetween(last, "HEAD"),
    });
  }
  return releases.reverse();
}

export function generate(): string {
  const version = JSON.parse(readFileSync("package.json", "utf8")).version as string;
  return renderChangelog(collectReleases(version));
}

if (import.meta.main) {
  const text = generate();
  if (process.argv.includes("--check")) {
    const cur = existsSync("CHANGELOG.md") ? readFileSync("CHANGELOG.md", "utf8") : "";
    if (cur !== text) {
      console.error("CHANGELOG.md is stale; run `bun scripts/changelog.ts`.");
      process.exit(1);
    }
  } else {
    writeFileSync("CHANGELOG.md", text);
    console.log("CHANGELOG.md updated");
  }
}
