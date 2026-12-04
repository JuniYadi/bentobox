import { expect, test } from "bun:test";
import { getHarnessMonogram } from "./monogram";

test("[ADR-0033.D1] monogram handles known and custom harness ids", () => {
  expect(getHarnessMonogram("claude")).toBe("Cl");
  expect(getHarnessMonogram("codex")).toBe("Cx");
  expect(getHarnessMonogram("omp")).toBe("om");
  expect(getHarnessMonogram("opencode")).toBe("Op");
  expect(getHarnessMonogram("pi")).toBe("pi");
  expect(getHarnessMonogram("agy")).toBe("Ag");
  expect(getHarnessMonogram("custom")).toBe("cu");
  expect(getHarnessMonogram("CLAUDE")).toBe("Cl");
  expect(getHarnessMonogram("")).toBe("");
  expect(getHarnessMonogram("X")).toBe("X");
});
