import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { RoutingSection as SectionType } from "./RoutingSection";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let createRoot: typeof CreateRoot;
let Section: typeof SectionType;
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ RoutingSection: Section } = await import("./RoutingSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0030.D4] failed routing load cannot overwrite saved settings and can be retried", async () => {
  let reads = 0; const writes: unknown[] = [];
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") { if (++reads === 1) throw new Error("settings unavailable"); return { "routing.default_effort": "high", "routing.unavailable_action": "fallback", "routing.auto_approve": true, "routing.auto_approve_max_tasks": "4", "routing.auto_approve_max_files": "6" }; }
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(node.textContent).toContain("settings unavailable");
  expect(Array.from(node.querySelectorAll("select, input")).every((element) => (element as HTMLInputElement).disabled)).toBe(true);
  expect(writes).toEqual([]);
  const retry = Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry loading settings")!;
  await act(async () => { retry.click(); });
  expect(node.querySelectorAll("select")[0].value).toBe("high");
  expect(node.querySelectorAll("select")[1].value).toBe("fallback");
  expect(node.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  expect(node.querySelectorAll<HTMLInputElement>('input[type="number"]')[0].value).toBe("4");
  expect(node.textContent).not.toContain("settings unavailable");
  expect(writes).toEqual([]);
  await act(async () => root.unmount()); node.remove();
});
