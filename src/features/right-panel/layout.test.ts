import { beforeEach, describe, expect, it } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { loadProjectPanelWidth, rightPanelTabIndex, rightPanelTabShortcutLabel, saveProjectPanelWidth } from "./layout";

if (typeof localStorage === "undefined") GlobalRegistrator.register();

const key = (code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe("right panel layout", () => {
  beforeEach(() => localStorage.clear());

  it("[ADR-0061.D3] persists the panel width per project", () => {
    expect(loadProjectPanelWidth("1")).toBeNull();
    saveProjectPanelWidth("1", 0.3);
    saveProjectPanelWidth("2", 0.4);
    expect(loadProjectPanelWidth("1")).toBe(0.3);
    expect(loadProjectPanelWidth("2")).toBe(0.4);
    saveProjectPanelWidth("1", null);
    expect(loadProjectPanelWidth("1")).toBeNull();
  });

  it("[ADR-0061.D3] ignores a corrupt stored width", () => {
    localStorage.setItem("bentobox:rightpanel:width:1", "wide");
    expect(loadProjectPanelWidth("1")).toBeNull();
  });

  it("[ADR-0061.D3] selects tabs with Mod+Shift+digit and leaves Mod+digit to the center tabs", () => {
    expect(rightPanelTabIndex(key("Digit2", { metaKey: true, shiftKey: true }), true, 3)).toBe(1);
    expect(rightPanelTabIndex(key("Digit9", { metaKey: true, shiftKey: true }), true, 3)).toBe(2);
    expect(rightPanelTabIndex(key("Digit4", { metaKey: true, shiftKey: true }), true, 3)).toBeNull();
    expect(rightPanelTabIndex(key("Digit1", { metaKey: true }), true, 3)).toBeNull();
    expect(rightPanelTabIndex(key("Digit1", { metaKey: true, shiftKey: true, altKey: true }), true, 3)).toBeNull();
    expect(rightPanelTabIndex(key("Digit1", { ctrlKey: true, shiftKey: true }), false, 3)).toBe(0);
    expect(rightPanelTabIndex(key("Digit1", { ctrlKey: true, shiftKey: true }), true, 3)).toBeNull();
    expect(rightPanelTabIndex(key("Digit1", { metaKey: true, shiftKey: true }), true, 0)).toBeNull();
  });

  it("[ADR-0061.D3] labels the shortcut for the first eight tabs", () => {
    expect(rightPanelTabShortcutLabel(0, true)).toBe("⇧⌘1");
    expect(rightPanelTabShortcutLabel(2, false)).toBe("Ctrl+Shift+3");
    expect(rightPanelTabShortcutLabel(8, true)).toBeNull();
  });
});
