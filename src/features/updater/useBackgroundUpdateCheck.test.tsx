import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRoot } from "react-dom/client";
import type { BackgroundUpdateCheck } from "./useBackgroundUpdateCheck";
import { ipc } from "../settings/test-ipc";

GlobalRegistrator.register();

const NOW = Date.parse("2026-01-10T12:00:00Z");
const HOUR = 60 * 60 * 1000;
let checks = 0;
let checkResult: unknown = null;
let checkFails = false;

mock.module("@tauri-apps/plugin-updater", () => ({
  Update: class { constructor(readonly metadata: unknown) {} },
  check: async () => { checks++; if (checkFails) throw new Error("offline"); return checkResult; },
}));
mock.module("@tauri-apps/plugin-process", () => ({ relaunch: async () => {} }));

// Exception: the hook must load after the Tauri modules are mocked.
const { useBackgroundUpdateCheck } = await import("./useBackgroundUpdateCheck");

let createRoot: typeof CreateRoot;
let hook: BackgroundUpdateCheck;
let settings: Record<string, unknown>;
let writes: Array<[string, unknown]>;
let root: Root;
let node: HTMLElement;

function Probe() { hook = useBackgroundUpdateCheck(); return null; }
const update = (version: string) => ({ version, currentVersion: "0.0.5", body: "notes" });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function launch(ms = 10_000) { await act(async () => { jest.advanceTimersByTime(ms); }); await flush(); await flush(); }

beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); });
beforeEach(async () => {
  jest.useFakeTimers();
  setSystemTime(NOW);
  checks = 0; checkResult = null; checkFails = false; writes = []; settings = {};
  ipc.handler = async (command, args) => {
    if (command === "settings_get") return settings[String(args?.key)] ?? null;
    if (command === "settings_set") { writes.push([String(args?.key), args?.value]); settings[String(args?.key)] = args?.value; return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  node = document.createElement("div"); document.body.appendChild(node); root = createRoot(node);
  await act(async () => { root.render(<Probe />); });
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); jest.useRealTimers(); setSystemTime(); ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

describe("[ADR-0013.D6] background update check", () => {
  test("does not check when automatic checks are turned off", async () => {
    settings["general.auto_check_updates"] = false;
    await launch();
    expect(checks).toBe(0);
    expect(hook.available).toBeNull();
  });

  test("does not check within 24 hours of the last check, and does once it is older", async () => {
    settings["general.update_last_check"] = String(NOW - 23 * HOUR);
    await launch();
    expect(checks).toBe(0);
    await act(async () => root.unmount());
    settings["general.update_last_check"] = new Date(NOW - 25 * HOUR).toISOString();
    root = createRoot(node);
    await act(async () => { root.render(<Probe />); });
    await launch();
    expect(checks).toBe(1);
    const stored = writes.find(([key]) => key === "general.update_last_check");
    expect(Number(stored?.[1])).toBeGreaterThanOrEqual(NOW);
    expect(Number(stored?.[1])).toBeLessThan(NOW + HOUR);
  });

  test("waits for the launch delay and rechecks on the daily interval while open", async () => {
    await launch(9_000);
    expect(checks).toBe(0);
    await launch(1_000);
    expect(checks).toBe(1);
    await launch(24 * HOUR);
    expect(checks).toBe(2);
  });

  test("an available update opens the dialog, and nothing is installed", async () => {
    checkResult = update("0.1.0");
    await launch();
    expect(hook.available?.version).toBe("0.1.0");
    expect(hook.dialogOpen).toBe(true);
    expect(hook.installing).toBe(false);
  });

  test("a skipped version is not offered", async () => {
    settings["general.update_skipped_version"] = "0.1.0";
    checkResult = update("0.1.0");
    await launch();
    expect(checks).toBe(1);
    expect(hook.available).toBeNull();
    expect(hook.dialogOpen).toBe(false);
  });

  test("Skip stores the version and clears the offer", async () => {
    checkResult = update("0.1.0");
    await launch();
    await act(async () => { hook.skip(); });
    expect(writes).toContainEqual(["general.update_skipped_version", "0.1.0"]);
    expect(hook.available).toBeNull();
    expect(hook.dialogOpen).toBe(false);
  });

  test("Later closes the dialog but keeps the update for the top-bar button, which reopens it", async () => {
    checkResult = update("0.1.0");
    await launch();
    await act(async () => { hook.later(); });
    expect(hook.dialogOpen).toBe(false);
    expect(hook.available?.version).toBe("0.1.0");
    await act(async () => { hook.openDialog(); });
    expect(hook.dialogOpen).toBe(true);
  });

  test("a later daily check does not reopen a dialog the user already dismissed", async () => {
    checkResult = update("0.1.0");
    await launch();
    await act(async () => { hook.later(); });
    await launch(24 * HOUR);
    expect(checks).toBe(2);
    expect(hook.dialogOpen).toBe(false);
    expect(hook.available?.version).toBe("0.1.0");
  });

  test("a failed check is silent and does not record a check time", async () => {
    checkFails = true;
    await launch();
    expect(checks).toBe(1);
    expect(hook.available).toBeNull();
    expect(hook.dialogOpen).toBe(false);
    expect(writes).toEqual([]);
  });

  test("unmounting clears the timers", async () => {
    await act(async () => root.unmount());
    await launch(24 * HOUR);
    expect(checks).toBe(0);
    root = createRoot(node);
    await act(async () => { root.render(<Probe />); });
  });

  test("[ADR-0013.D6] schedules the remaining time when last check was under 24h ago", async () => {
    settings["general.update_last_check"] = String(NOW - 23 * HOUR);
    await launch();
    expect(checks).toBe(0);
    await launch(HOUR);
    expect(checks).toBe(1);
  });

  test("rechecks on window focus once 24h has elapsed", async () => {
    await launch();
    expect(checks).toBe(1);
    setSystemTime(NOW + 25 * HOUR);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(checks).toBe(2);
  });

  test("checkNow triggers an immediate check and opens the dialog when an update is available", async () => {
    checkResult = update("0.2.0");
    let result: unknown;
    await act(async () => { result = await hook.checkNow(); });
    expect(checks).toBe(1);
    expect(result).toEqual({ status: "available", version: "0.2.0" });
    expect(hook.dialogOpen).toBe(true);
    expect(writes.some(([key]) => key === "general.update_last_check")).toBe(true);
  });
});
