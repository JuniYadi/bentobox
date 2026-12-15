import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

mock.module("@tauri-apps/api/core", () => ({ invoke: async () => null, transformCallback: () => 0, Channel: class {} }));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {}, emit: async () => {} }));

const { createRoot } = await import("react-dom/client");
const { RightPanel } = await import("../../components/layout/RightPanel");
const { isMacPlatform } = await import("../../components/layout/keyboard");

let container: HTMLDivElement;
let root: Root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const seedTabs = () => {
  localStorage.setItem("bentobox:rightpanel:tabs:/p", JSON.stringify({ tabs: [{ id: "list", type: "github-list", params: {} }, { id: "git", type: "git", params: {} }, { id: "files", type: "files", params: {} }], activeId: "list" }));
  localStorage.setItem("bentobox:rightpanel:migrated:/p", "1");
};
const press = async (code: string) => {
  const mac = isMacPlatform();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code, metaKey: mac, ctrlKey: !mac, shiftKey: true, bubbles: true }));
    await flush();
  });
};
const selected = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

describe("[ADR-0061.D3] right panel layout", () => {
  beforeEach(() => {
    localStorage.clear();
    seedTabs();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });
  afterAll(() => { GlobalRegistrator.unregister(); });

  test("Mod+Shift+digit selects the right-panel tab at that position, and Mod+Shift+9 the last", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/p" />); await flush(); });
    expect(selected()).toBe("GitHub");
    await press("Digit2");
    expect(selected()).toBe("Git");
    await press("Digit9");
    expect(selected()).toBe("Files");
    await press("Digit5");
    expect(selected()).toBe("Files");
  });

  test("a hidden panel ignores the tab shortcuts", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/p" visible={false} />); await flush(); });
    await press("Digit2");
    expect(selected()).toBe("GitHub");
  });

  test("tab tooltips show their shortcut", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/p" />); await flush(); });
    const title = container.querySelectorAll('[role="tab"]')[1]?.getAttribute("title") ?? "";
    expect(title.startsWith("Git ")).toBe(true);
    expect(title.endsWith("2")).toBe(true);
  });

  test("the expand button toggles full width and reflects its state", async () => {
    let toggles = 0;
    await act(async () => { root.render(<RightPanel projectPath="/p" expanded={false} onToggleExpanded={() => { toggles++; }} />); await flush(); });
    const expand = container.querySelector<HTMLButtonElement>('button[aria-label="Expand panel to full width"]');
    expect(expand?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { expand?.click(); await flush(); });
    expect(toggles).toBe(1);
    await act(async () => { root.render(<RightPanel projectPath="/p" expanded onToggleExpanded={() => { toggles++; }} />); await flush(); });
    expect(container.querySelector('button[aria-label="Restore panel width"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  test("no expand button without a handler", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/p" />); await flush(); });
    expect(container.querySelector('button[aria-label="Expand panel to full width"]')).toBeNull();
  });
});
