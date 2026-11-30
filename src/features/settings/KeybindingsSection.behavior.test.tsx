import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { KeybindingsSection as SectionType } from "./KeybindingsSection";
import { defaultShortcuts, shortcut, type ShortcutBindings } from "../../components/layout/keyboard";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let saved = "";
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Load after installing the settings mock.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ KeybindingsSection: Section } = await import("./KeybindingsSection")); });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => { ipc.handler = async () => null; });

test("[ADR-0030.D4] conflict leaves the binding untouched and a replacement is persisted and dispatched", async () => {
  ipc.handler = async (command, args) => { if (command === "settings_set") saved = String(args?.value); return null; };
  const node = document.createElement("div"); document.body.appendChild(node);
  const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const buttons = () => Array.from(node.querySelectorAll("button"));
  const modifier: { metaKey?: boolean; ctrlKey?: boolean } = /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  await act(async () => { buttons()[0].click(); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", ...modifier })); });
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("already in use");
  expect(saved).toBe("");
  await act(async () => { buttons()[0].click(); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j", ...modifier })); });
  const bindings = JSON.parse(saved) as ShortcutBindings;
  expect(shortcut({ code: "KeyJ", metaKey: !!modifier.metaKey, ctrlKey: !!modifier.ctrlKey, altKey: false, shiftKey: false }, /Mac|iPhone|iPad/.test(navigator.platform), bindings)).toBe("left");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] a key pressed without Ctrl, Alt or ⌘ is refused and nothing is saved", async () => {
  const writes: unknown[] = [];
  ipc.handler = async (command, args) => { if (command === "settings_set") writes.push(args); return null; };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  for (const init of [{ code: "KeyJ", key: "j" }, { code: "KeyJ", key: "J", shiftKey: true }]) {
    await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Record")!.click(); });
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", init)); });
    expect(node.querySelector('[role="alert"]')?.textContent).toContain("needs Ctrl, Alt or ⌘");
  }
  expect(writes).toEqual([]);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] searching shortcut text filters actions and reports no matches", async () => {
  ipc.handler = async () => null;
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Search keybindings"]')!;
  const search = async (value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await search("keyk"); expect(node.textContent).toContain("Search sessions"); expect(node.textContent).not.toContain("Toggle sidebar");
  await search("not-a-shortcut"); expect(node.textContent).toContain("No shortcuts match.");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] shortcut recording remains disabled after a load error until retry succeeds", async () => {
  let reads = 0; const writes: unknown[] = [];
  const bindings = { ...defaultShortcuts(/Mac|iPhone|iPad/.test(navigator.platform)), left: "Ctrl+Shift+KeyJ" };
  ipc.handler = async (command, args) => {
    if (command === "settings_get") { if (++reads === 1) throw new Error("shortcuts unavailable"); return JSON.stringify(bindings); }
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(node.textContent).toContain("shortcuts unavailable");
  expect(Array.from(node.querySelectorAll("button")).filter((button) => button.textContent === "Record").every((button) => button.disabled)).toBe(true);
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry loading shortcuts")!.click(); });
  expect(node.textContent).toContain("Ctrl+Shift+KeyJ"); expect(node.textContent).not.toContain("shortcuts unavailable");
  expect(Array.from(node.querySelectorAll("button")).filter((button) => button.textContent === "Record").every((button) => !button.disabled)).toBe(true);
  expect(writes).toEqual([]);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] a recorded Ctrl and Meta shortcut remains dispatchable", async () => {
  let value = "";
  ipc.handler = async (command, args) => { if (command === "settings_set") value = String(args?.value); return null; };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Record")!.click(); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j", metaKey: true, ctrlKey: true })); });
  const bindings = JSON.parse(value) as ShortcutBindings;
  expect(bindings.left).toBe("Meta+Ctrl+KeyJ");
  for (const mac of [true, false]) {
    expect(shortcut({ code: "KeyJ", metaKey: true, ctrlKey: true, altKey: false, shiftKey: false }, mac, bindings)).toBe("left");
  }
  await act(async () => root.unmount()); node.remove();
});
