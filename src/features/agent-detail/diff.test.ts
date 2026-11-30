import { expect, test } from "bun:test";
import { numberDiff } from "./diff";

test("[ADR-0035.D2] file headers stay unnumbered and a removed line starting with -- is numbered", () => {
  const lines = numberDiff("--- a/f\n+++ b/f\n@@ -5,3 +5,2 @@\n ctx\n--- old\n+new").split("\n");
  expect(lines[0]).toBe("      --- a/f");
  expect(lines[1]).toBe("      +++ b/f");
  expect(lines[3]).toBe("    5    5  ctx");
  expect(lines[4]).toBe("    6      --- old");
  expect(lines[5]).toBe("        6 +new");
});

test("[ADR-0035.D2] each hunk restarts numbering from its own header", () => {
  const lines = numberDiff("@@ -1 +1 @@\n-a\n+b\n@@ -20,2 +20,2 @@\n x\n-y\n+z").split("\n");
  expect(lines[1]).toBe("    1      -a");
  expect(lines[2]).toBe("        1 +b");
  expect(lines[4]).toBe("   20   20  x");
  expect(lines[5]).toBe("   21      -y");
});
