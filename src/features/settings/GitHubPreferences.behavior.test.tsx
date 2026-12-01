import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { GitHubPreferences as Preferences } from "./GitHubPreferences";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let createRoot: typeof CreateRoot;
let Section: typeof Preferences;
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ GitHubPreferences: Section } = await import("./GitHubPreferences")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0030.D4] default repository persists and shows validation failures", async () => {
  let saved = "old/repo";
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") return { "github.default_repository": saved };
    if (command === "settings_set" && args?.key === "github.default_repository") {
      if (args.value === "invalid") throw new Error("Invalid repository; use owner/repository");
      saved = String(args.value); return null;
    }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section available statusLoading={false} onRecheck={async () => {}} />); });
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Default repository"]')!;
  expect(input.value).toBe("old/repo");
  const change = async (value: string) => {
    await act(async () => { input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.blur(); });
  };
  await change("invalid"); expect(saved).toBe("old/repo"); expect(node.textContent).toContain("Invalid repository");
  await change("new/repo"); expect(saved).toBe("new/repo"); expect(node.textContent).not.toContain("Invalid repository");
  await act(async () => root.unmount());
  const restored = createRoot(node);
  await act(async () => { restored.render(<Section available statusLoading={false} onRecheck={async () => {}} />); });
  expect(node.querySelector<HTMLInputElement>('input[aria-label="Default repository"]')!.value).toBe("new/repo");
  await act(async () => restored.unmount()); node.remove();
});

test("[ADR-0030.D4] a failed GitHub settings load cannot overwrite preferences and can retry", async () => {
  let reads = 0; const writes: unknown[] = [];
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") { if (++reads === 1) throw new Error("settings unavailable"); return { "github.default_repository": "owner/repo", "github.default_state": "closed", "github.assigned_to_me": true }; }
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section available statusLoading={false} onRecheck={async () => {}} />); });
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Default repository"]')!;
  expect(input.disabled).toBe(true); expect(node.querySelector("select")!.disabled).toBe(true);
  expect(node.textContent).toContain("settings unavailable"); expect(writes).toEqual([]);
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry loading settings")!.click(); });
  expect(input.disabled).toBe(false); expect(input.value).toBe("owner/repo");
  expect(node.querySelector("select")!.value).toBe("closed"); expect(node.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  expect(node.textContent).not.toContain("settings unavailable"); expect(writes).toEqual([]);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] GitHub settings loading is distinct from a load failure", async () => {
  const pending = Promise.withResolvers<unknown>();
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return pending.promise;
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section available statusLoading={false} onRecheck={async () => {}} />); });
  expect(node.querySelector('[role="status"]')?.textContent).toContain("Loading GitHub settings");
  expect(node.querySelector<HTMLInputElement>('input[aria-label="Default repository"]')!.disabled).toBe(true);
  await act(async () => { pending.reject(new Error("load failed")); });
  expect(node.querySelector('[role="status"]')).toBeNull();
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("load failed");
  expect(node.textContent).toContain("Retry loading settings");
  await act(async () => root.unmount()); node.remove();
});
