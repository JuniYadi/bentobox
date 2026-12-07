import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

describe("global scrollbar", () => {
  test("[ADR-0064.D1] dark theme sets a dark color-scheme and a visible scrollbar thumb", () => {
    expect(css).toContain(":root.dark { color-scheme: dark; }");
    expect(css).toMatch(/scrollbar-color:\s*color-mix/);
    expect(css).toContain("::-webkit-scrollbar-thumb");
  });
});
