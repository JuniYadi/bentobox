import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { setTimeout as delay } from "node:timers/promises";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D1] cancelling the native picker preserves onboarding and adding a project opens its tree", async () => {
  let registered = false;
  const choices = [null, "/repo"];
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
  const invoke = mock(async (command: string) => {
    switch (command) {
      case "project_tree": return registered ? [{ project, sessions: [] }] : [];
      case "project_unassigned_sessions": case "session_list": case "teams_list": case "list_detected_harnesses": return [];
      case "plugin:dialog|open": return choices.shift();
      case "project_add": registered = true; return project;
      case "plugin:event|listen": return 1;
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
      default: return null;
    }
  });
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke, transformCallback: () => 1 } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<App />); });
  expect(container.textContent).toContain("Welcome to BentoBox");
  await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Add project")!.click(); });
  expect(container.textContent).toContain("Welcome to BentoBox");
  expect(registered).toBe(false);
  await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Add project")!.click(); });
  expect(registered).toBe(true);
  expect(container.textContent).toContain("Repo");
  expect(container.textContent).not.toContain("Welcome to BentoBox");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0037.D1] a failed harness probe is retriable and an empty successful result shows unavailable harnesses", async () => {
  const firstProbe = Promise.withResolvers<unknown[]>();
  const retryProbe = Promise.withResolvers<unknown[]>();
  const finalProbe = Promise.withResolvers<unknown[]>();
  let attempt = 0;
  let probes = 0;
  const invoke = mock(async (command: string) => {
    switch (command) {
      case "list_detected_harnesses":
        probes++;
        return [firstProbe.promise, retryProbe.promise, finalProbe.promise][attempt];
      case "project_tree": case "project_unassigned_sessions": case "session_list": case "teams_list": return [];
      case "plugin:event|listen": return 1;
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
      default: return null;
    }
  });
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke, transformCallback: () => 1 } });
  // React DOM and Radix require the registered test document before loading.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<App />); });
  expect(container.querySelector('[aria-label="Checking harnesses"][aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull();
  expect(container.textContent).not.toContain("Claude Code unavailable");
  await act(async () => { firstProbe.reject("probe failed"); await delay(0); });
  expect(container.textContent).toContain("Could not check harnesses: probe failed");
  expect(container.textContent).not.toContain("Claude Code unavailable");
  const initialProbes = probes;
  attempt = 1;
  await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click(); });
  expect(probes).toBeGreaterThan(initialProbes);
  expect(container.querySelector('[aria-label="Checking harnesses"][aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull();
  expect(container.textContent).not.toContain("probe failed");
  await act(async () => { retryProbe.reject("still failing"); await delay(0); });
  expect(container.textContent).toContain("Could not check harnesses: still failing");
  expect(container.textContent).not.toContain("Claude Code unavailable");
  attempt = 2;
  await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click(); });
  expect(container.querySelector('[aria-label="Checking harnesses"][aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull();
  await act(async () => { finalProbe.resolve([]); await delay(0); });
  expect(container.querySelector('[aria-label="Checking harnesses"]')).toBeNull();
  expect(container.textContent).toContain("⚠ Claude Code unavailable");
  expect(container.textContent).toContain("⚠ Codex unavailable");
  await act(async () => root.unmount());
  container.remove();
});
