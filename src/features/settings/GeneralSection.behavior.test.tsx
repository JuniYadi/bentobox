import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { GeneralSection as SectionType } from "./GeneralSection";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Import after the IPC boundary mock is installed.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ GeneralSection: Section } = await import("./GeneralSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0030.D3] theme is saved before being applied and the update channel is saved without a duplicate Updates block", async () => {
  const writes: Array<[unknown, unknown]> = []; const calls: string[] = [];
  ipc.handler = async (command, args) => {
    calls.push(command);
    if (command === "settings_get_all") return {};
    if (command === "plugin:autostart|is_enabled") return false;
    if (command === "settings_set") { writes.push([args?.key, args?.value]); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node); let applied = "";
  const changed = (event: Event) => { applied = (event as CustomEvent<string>).detail; };
  window.addEventListener("bentobox-theme", changed);
  await act(async () => { root.render(<Section />); });
  const lightTheme = node.querySelector<HTMLButtonElement>('button[data-theme-option="light"]')!;
  await act(async () => { lightTheme.click(); });
  expect(writes).toContainEqual(["general.theme", "light"]); expect(applied).toBe("light");
  const update = Array.from(node.querySelectorAll("select")).find((item) => Array.from(item.options).some((option) => option.value === "beta"))!;
  await act(async () => { update.value = "beta"; update.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(writes).toContainEqual(["general.update_channel", "beta"]);
  expect(node.textContent).not.toContain("App updates"); expect(node.textContent).not.toContain("Check for updates"); expect(calls).not.toContain("updater_check_beta");
  await act(async () => root.unmount()); node.remove(); window.removeEventListener("bentobox-theme", changed);
});

test("[ADR-0030.D3] a failed preferences load cannot overwrite saved values and can retry", async () => {
  let reads = 0; const writes: unknown[] = [];
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") { if (++reads === 1) throw new Error("preferences unavailable"); return { "general.theme": "light", "general.editor": "code" }; }
    if (command === "plugin:autostart|is_enabled") return false;
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const lightTheme = node.querySelector<HTMLButtonElement>('button[data-theme-option="light"]')!;
  expect(lightTheme.closest("fieldset")!.disabled).toBe(true); expect(node.textContent).toContain("preferences unavailable");
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry loading preferences")!.click(); });
  expect(lightTheme.closest("fieldset")!.disabled).toBe(false); expect(lightTheme.getAttribute("aria-pressed")).toBe("true");
  expect(node.querySelector<HTMLInputElement>('input[aria-label="Editor command"]')!.value).toBe("code");
  expect(node.textContent).not.toContain("preferences unavailable"); expect(writes).toEqual([]);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] toggling launch at login changes the OS registration and stores no setting", async () => {
  const calls: string[] = []; const writes: unknown[] = [];
  ipc.handler = async (command, args) => {
    calls.push(command);
    if (command === "settings_get_all") return {};
    if (command === "plugin:autostart|is_enabled") return false;
    if (command === "plugin:autostart|enable") return null;
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const box = Array.from(node.querySelectorAll("label")).find((label) => label.textContent?.includes("Launch at login"))!.querySelector("input")!;
  expect(box.checked).toBe(false);
  await act(async () => { box.click(); });
  expect(calls).toContain("plugin:autostart|enable");
  expect(writes).toEqual([]);
  expect(box.checked).toBe(true);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] General does not offer an activity default that has no consumer", async () => {
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return {};
    if (command === "plugin:autostart|is_enabled") return false;
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(node.textContent).not.toContain("Show activity by default");
  const options = Array.from(node.querySelectorAll<HTMLButtonElement>('button[data-theme-option]')).map((btn) => btn.dataset.themeOption);
  expect(options).toEqual(["system", "light", "catppuccin-latte", "rose-pine-dawn", "tokyo-day", "gruvbox-light", "dark", "tokyo-night", "catppuccin-mocha", "nord", "gruvbox"]);
  await act(async () => root.unmount()); node.remove();
});

test("file review line wrap defaults to enabled (80 chars) and persists changes in General", async () => {
  const writes: unknown[] = [];
  const dispatched: boolean[] = [];
  const onEvent = (event: Event) => { dispatched.push((event as CustomEvent<boolean>).detail); };
  window.addEventListener("bentobox-file-wrap", onEvent);
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") return {};
    if (command === "plugin:autostart|is_enabled") return false;
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const box = Array.from(node.querySelectorAll("label")).find((label) => label.textContent?.includes("Wrap file review lines at 80 characters"))!.querySelector("input")!;
  expect(box.checked).toBe(true);
  await act(async () => { box.click(); });
  expect(box.checked).toBe(false);
  expect(writes).toEqual([{ key: "general.file_wrap", value: false }]);
  expect(dispatched).toEqual([false]);
  window.removeEventListener("bentobox-file-wrap", onEvent);
  await act(async () => root.unmount()); node.remove();
});
