import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import { ipc } from "../settings/test-ipc";
import type { UsageSection as SectionType } from "./UsageSection";

GlobalRegistrator.register();
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Import after the IPC boundary mock is installed.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ UsageSection: Section } = await import("./UsageSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

const status = (over: Record<string, unknown> = {}) => ({ state: "fresh", source: "downloaded", fetched_at_ms: 1_700_000_000_000, models: 10070, sha256: "abc", auto_refresh: true, last_error: null, retry_at_ms: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({ bucket: "2026-12-09", group: "claude", turns: 2, input: 2000, output: 200, cache_read: 5000, cache_write: 100, thought: 0, cost_reported: 0, cost_estimated: 0.009, unpriced_turns: 0, ...over });
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

test("[ADR-0083.D4] the dashboard lists ledger rows with a total, and changing the period or grouping asks the ledger again", async () => {
  const asked: Array<Record<string, unknown>> = [];
  ipc.handler = async (command, args) => {
    if (command === "pricing_status") return status();
    if (command === "get_usage_ledger") { asked.push(args ?? {}); return [row(), row({ group: "agy", turns: 1, input: 1000, unpriced_turns: 1, cost_estimated: 0 })]; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); }); await flush();
  expect(node.textContent).toContain("claude"); expect(node.textContent).toContain("$0.009");
  expect(node.querySelector("tfoot")!.textContent).toContain("3"); // total turns
  expect(asked[0]).toMatchObject({ bucket: "day", groupBy: "harness" });
  const click = async (label: string) => { const button = Array.from(node.querySelectorAll("button")).find((item) => item.textContent === label)!; await act(async () => { button.click(); }); await flush(); };
  await click("Monthly"); await click("By model");
  expect(asked[asked.length - 1]).toMatchObject({ bucket: "month", groupBy: "model" });
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0083.D4] an empty ledger says so and a failed read is shown", async () => {
  let fail = false;
  ipc.handler = async (command) => {
    if (command === "pricing_status") return status();
    if (command === "get_usage_ledger") { if (fail) throw new Error("db locked"); return []; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); }); await flush();
  expect(node.textContent).toContain("No usage recorded in this range yet.");
  fail = true;
  const weekly = Array.from(node.querySelectorAll("button")).find((item) => item.textContent === "Weekly")!;
  await act(async () => { weekly.click(); }); await flush();
  expect(node.querySelector('[role="alert"]')!.textContent).toContain("db locked");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0083.D2] Refresh now refreshes the prices, and a failed refresh keeps the old status and shows why", async () => {
  let refreshes = 0; const writes: Array<[unknown, unknown]> = [];
  ipc.handler = async (command, args) => {
    if (command === "pricing_status") return status({ state: "stale", source: "bundled", fetched_at_ms: null });
    if (command === "get_usage_ledger") return [];
    if (command === "settings_set") { writes.push([args?.key, args?.value]); return null; }
    if (command === "pricing_refresh") { refreshes += 1; if (refreshes === 1) return status(); throw new Error("A refresh is already running"); }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); }); await flush();
  expect(node.textContent).toContain("Built-in snapshot · date unknown · older than 24 hours");
  const refresh = () => Array.from(node.querySelectorAll("button")).find((item) => item.textContent === "Refresh now")!;
  await act(async () => { refresh().click(); }); await flush();
  expect(node.textContent).toContain("Downloaded ·"); expect(node.textContent).not.toContain("Built-in snapshot");
  await act(async () => { refresh().click(); }); await flush();
  expect(node.textContent).toContain("A refresh is already running"); expect(node.textContent).toContain("Downloaded ·");
  const auto = node.querySelector<HTMLButtonElement>('button[aria-label="Refresh prices automatically"]')!;
  await act(async () => { auto.click(); }); await flush();
  expect(writes).toContainEqual(["pricing.auto_refresh", false]);
  await act(async () => root.unmount()); node.remove();
});
