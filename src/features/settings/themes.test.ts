import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { readFileSync } from "node:fs";
import { applyTheme, resolveTheme, THEME_OPTIONS, themeScheme } from "./themes";

const css = readFileSync(new URL("../../styles/globals.css", import.meta.url), "utf8");

describe("curated themes", () => {
  beforeAll(() => GlobalRegistrator.register());
  afterAll(() => GlobalRegistrator.unregister());

  test("every non-default theme option has a matching data-theme rule in globals.css", () => {
    expect(THEME_OPTIONS.filter((o) => o.scheme === "light")).toHaveLength(5);
    expect(THEME_OPTIONS.filter((o) => o.scheme === "dark")).toHaveLength(5);
    for (const option of THEME_OPTIONS) {
      if (option.id === "dark") continue;
      expect(css).toContain(`:root[data-theme="${option.id}"]`);
    }
  });

  test("resolveTheme handles system, curated dark/light presets, and unknown values", () => {
    expect(resolveTheme("system", true)).toEqual({ theme: "dark", scheme: "dark" });
    expect(resolveTheme("system", false)).toEqual({ theme: "light", scheme: "light" });
    expect(resolveTheme("tokyo-night", false)).toEqual({ theme: "tokyo-night", scheme: "dark" });
    expect(resolveTheme("catppuccin-latte", true)).toEqual({ theme: "catppuccin-latte", scheme: "light" });
    expect(resolveTheme("unknown-theme", false)).toEqual({ theme: "light", scheme: "light" });
  });

  test("themeScheme returns light for light presets and dark otherwise", () => {
    expect(themeScheme("light")).toBe("light");
    expect(themeScheme("catppuccin-latte")).toBe("light");
    expect(themeScheme("tokyo-night")).toBe("dark");
    expect(themeScheme(undefined)).toBe("dark");
  });

  test("applyTheme sets dataset.theme and toggles .dark class on documentElement", () => {
    applyTheme("catppuccin-latte", true);
    expect(document.documentElement.dataset.theme).toBe("catppuccin-latte");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    applyTheme("nord", false);
    expect(document.documentElement.dataset.theme).toBe("nord");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
