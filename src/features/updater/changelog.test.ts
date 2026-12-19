import { describe, expect, test } from "bun:test";
import { compareSemver, compareUrl, extractChangelogBetween, parseChangelogSections } from "./changelog";

const SAMPLE_CHANGELOG = `# Changelog

All notable changes to BentoBox are documented here.

## [0.8.3] - 2026-12-19

### Bug Fixes

- fix A

## [0.8.2] - 2026-12-19

### Features

- feat B

## [0.8.1] - 2026-12-16

### Bug Fixes

- fix C

## [0.8.0] - 2026-12-16

### Features

- feat D
`;

describe("updater changelog helpers", () => {
  test("compareSemver compares releases and prereleases", () => {
    expect(compareSemver("0.8.3", "0.8.2")).toBeGreaterThan(0);
    expect(compareSemver("0.8.2", "0.8.3")).toBeLessThan(0);
    expect(compareSemver("v0.8.3", "0.8.3")).toBe(0);
    expect(compareSemver("0.8.3-beta.1", "0.8.3")).toBeLessThan(0);
    expect(compareSemver("0.8.3-beta.2", "0.8.3-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("invalid", "0.8.3")).toBeNull();
  });

  test("parseChangelogSections parses version headers and bodies", () => {
    const sections = parseChangelogSections(SAMPLE_CHANGELOG);
    expect(sections.map((section) => section.version)).toEqual(["0.8.3", "0.8.2", "0.8.1", "0.8.0"]);
    expect(sections[0].body).toContain("- fix A");
    expect(sections[0].body).not.toContain("- feat B");
  });

  test("extractChangelogBetween returns all versions between current (exclusive) and new (inclusive)", () => {
    const range = extractChangelogBetween(SAMPLE_CHANGELOG, "0.8.0", "0.8.3");
    expect(range).not.toBeNull();
    expect(range?.versions).toEqual(["0.8.3", "0.8.2", "0.8.1"]);
    expect(range?.markdown).toContain("## [0.8.3]");
    expect(range?.markdown).toContain("## [0.8.2]");
    expect(range?.markdown).toContain("## [0.8.1]");
    expect(range?.markdown).not.toContain("## [0.8.0]");
  });

  test("extractChangelogBetween returns null when no sections match or versions are invalid", () => {
    expect(extractChangelogBetween(SAMPLE_CHANGELOG, "0.8.3", "0.8.3")).toBeNull();
    expect(extractChangelogBetween(SAMPLE_CHANGELOG, "0.9.0", "0.8.3")).toBeNull();
    expect(extractChangelogBetween(SAMPLE_CHANGELOG, "bad", "0.8.3")).toBeNull();
    expect(extractChangelogBetween("# empty", "0.8.0", "0.8.3")).toBeNull();
  });

  test("compareUrl builds normalized GitHub compare link", () => {
    expect(compareUrl("v0.8.0", "0.8.3")).toBe("https://github.com/JuniYadi/bentobox/compare/v0.8.0...v0.8.3");
  });
});
