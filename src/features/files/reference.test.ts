import { expect, test } from "bun:test";
import { isFileReference } from "./reference";

const harnesses = ["claude", "omp"];

test("[ADR-0067.D3] a path with a dotted last segment or a trailing slash is a file reference", () => {
  expect(isFileReference("@src/foo.ts", harnesses)).toBe(true);
  expect(isFileReference("@src/lib/", harnesses)).toBe(true);
  expect(isFileReference("@a/b/c.md", harnesses)).toBe(true);
});

test("[ADR-0067.D3] known harness routes, teams and unknown-harness typos stay routes", () => {
  expect(isFileReference("@claude/sonnet", harnesses)).toBe(false);
  expect(isFileReference("@claude/sonnet-4.5", harnesses)).toBe(false);
  expect(isFileReference("@team:review", harnesses)).toBe(false);
  expect(isFileReference("@claud/sonnet", harnesses)).toBe(false);
  expect(isFileReference("@README.md", harnesses)).toBe(false);
});
