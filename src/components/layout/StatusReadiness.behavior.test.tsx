import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D5] harness readiness and unavailable status are labeled without relying on color", async () => {
  const harnesses = [
    { capabilities: { harness_id: "claude", display_name: "Claude Code" }, runnable: true, launch_note: null },
    { capabilities: { harness_id: "codex", display_name: "Codex" }, runnable: true, launch_note: null },
    { capabilities: { harness_id: "omp", display_name: "omp" }, runnable: false, launch_note: "Not found" },
  ];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    invoke: async (command: string, args?: { harnessId?: string }) => {
      switch (command) {
        case "list_detected_harnesses": return harnesses;
        case "auth_status": return { state: args?.harnessId === "claude" ? "authenticated" : "unavailable", auth_method: null };
        case "get_account_quota": return { remaining: { status: "unavailable", reason: "Not reported" } };
        case "gh_check_status": return { installed: false, authenticated: false, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar />));
  expect(container.textContent).toContain("Claude Code ready");
  expect(container.textContent).toContain("Codex authentication unavailable");
  expect(container.textContent).toContain("omp unavailable");
  expect(container.textContent).toContain("Context unavailable");
  expect(container.textContent).toContain("quota Unavailable");
  expect(container.textContent).toContain("gh Unavailable");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] status values show loading until probes resolve", async () => {
  const harnesses = Promise.withResolvers<unknown>();
  const usage = Promise.withResolvers<unknown>();
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return harnesses.promise;
      if (command === "get_session_usage") return usage.promise;
      if (command === "plugin:event|listen") return 1;
      if (command === "gh_check_status") return { installed: false, authenticated: false, message: "Unavailable" };
      return null;
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar selectedSessionId={42} />));
  expect(container.textContent).toContain("Loading harnesses…");
  expect(container.textContent).toContain("Loading usage…");
  expect(container.textContent).toContain("Loading quota…");
  expect(container.textContent).toContain("Checking gh…");
  await act(async () => { harnesses.resolve([]); usage.resolve({ session_id: 42, total: { input_tokens: 0, output_tokens: 0, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 0 }); await Promise.all([harnesses.promise, usage.promise]); });
  expect(container.textContent).toContain("Harnesses unavailable");
  expect(container.textContent).toContain("Usage unavailable");
  expect(container.textContent).toContain("quota Unavailable");
  expect(container.textContent).toContain("gh Unavailable");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] failed harness detection is distinguished from an empty inventory", async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") throw new Error("probe failed");
      if (command === "gh_check_status") return { installed: true, authenticated: true, username: "alice", message: "Signed in" };
      return null;
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar />));
  const error = container.querySelector('[role="alert"]');
  expect(error?.textContent).toBe("Harness detection failed");
  expect(error?.getAttribute("title")).toContain("probe failed");
  expect(container.textContent).toContain("gh @alice");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] GitHub probe failures are reported and clear after a successful refresh", async () => {
  let failed = true;
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return [];
      if (command === "gh_check_status") {
        if (failed) throw new Error("GitHub probe failed");
        return { installed: true, authenticated: true, username: "alice", message: "Signed in" };
      }
      return null;
    },
  } });
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar />));
  const error = container.querySelector('[title="GitHub probe failed"]');
  expect(error?.textContent).toBe("gh Unavailable");
  expect(error?.getAttribute("title")).toContain("GitHub probe failed");
  expect(error?.getAttribute("aria-label")).toBe("gh unavailable: GitHub probe failed");
  failed = false;
  await act(async () => window.dispatchEvent(new Event("bentobox-harnesses-changed")));
  expect(container.querySelector('[title="GitHub probe failed"]')).toBeNull();
  expect(container.textContent).toContain("gh @alice");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] a failed usage refresh replaces stale totals and ignores older responses", async () => {
  const older = Promise.withResolvers<unknown>();
  let calls = 0;
  let emit: (event: { payload: { sessionId: number; eventId: number } }) => void = () => { throw new Error("runner listener not registered"); };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: (callback: typeof emit) => { emit = callback; return 1; },
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return [];
      if (command === "gh_check_status") return { installed: false, authenticated: false, message: "Unavailable" };
      if (command === "plugin:event|listen") return 1;
      if (command === "get_session_usage") {
        calls += 1;
        if (calls === 2) return older.promise;
        if (calls === 3) throw new Error("usage probe failed");
        return { session_id: 42, total: { input_tokens: 10, output_tokens: 5, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 1 };
      }
      return null;
    },
  } });
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar selectedSessionId={42} />));
  expect(container.textContent).toContain("15 tokens");
  await act(async () => { emit({ payload: { sessionId: 42, eventId: 1 } }); emit({ payload: { sessionId: 42, eventId: 2 } }); });
  const error = container.querySelector('[title="usage probe failed"]');
  expect(error?.textContent).toContain("Usage unavailable");
  expect(error?.getAttribute("aria-label")).toBe("Usage unavailable: usage probe failed");
  await act(async () => { older.resolve({ session_id: 42, total: { input_tokens: 90, output_tokens: 10, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 1 }); await older.promise; });
  expect(container.textContent).not.toContain("100 tokens");
  expect(container.textContent).toContain("Usage unavailable");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] context shows live reported occupancy and rejects unknown capacity", async () => {
  let context: unknown = { used: 250, size: 1000, plan_task_id: "task-a" };
  let emit: (event: { payload: { sessionId: number; eventId: number } }) => void = () => { throw new Error("runner listener not registered"); };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: (callback: typeof emit) => { emit = callback; return 1; },
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return [];
      if (command === "gh_check_status") return { installed: false, authenticated: false, message: "Unavailable" };
      if (command === "plugin:event|listen") return 1;
      if (command === "get_session_usage") return { session_id: 42, context, total: { input_tokens: 0, output_tokens: 0, tokens_reported: false, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 1 };
      return null;
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar selectedSessionId={42} />));
  expect(container.textContent).toContain("Context 250 / 1,000 (25%)");
  context = { used: 0, size: 1000, plan_task_id: "task-a" };
  await act(async () => { emit({ payload: { sessionId: 42, eventId: 1 } }); });
  expect(container.textContent).toContain("Context 0 / 1,000 (0%)");
  for (const invalid of [null, { used: 5 }, { used: 5, size: 0 }, { used: -1, size: 100 }, { used: Infinity, size: 100 }]) {
    context = invalid;
    await act(async () => { emit({ payload: { sessionId: 42, eventId: 2 } }); });
    expect(container.textContent).toContain("Context unavailable");
    expect(container.textContent).not.toContain("NaN");
    expect(container.textContent).not.toContain("Infinity");
  }
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0045.D3] agy readiness comes from its model catalog, never a shell auth probe", async () => {
  let agyCatalog = "ready";
  const probed: string[] = [];
  const harnesses = [
    { capabilities: { harness_id: "agy", display_name: "Antigravity" }, runnable: true, launch_note: null },
    { capabilities: { harness_id: "claude", display_name: "Claude Code" }, runnable: true, launch_note: null },
  ];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    invoke: async (command: string, args?: { harnessId?: string; harness?: string }) => {
      switch (command) {
        case "list_detected_harnesses": return harnesses;
        case "agent_list_models": probed.push(String(args?.harness)); return { models: [], currentModel: null, effort: null, status: agyCatalog, note: null };
        case "auth_status": return { state: args?.harnessId === "claude" ? "authenticated" : "unavailable", auth_method: null };
        case "get_account_quota": return { remaining: { status: "unavailable", reason: "Not reported" } };
        case "gh_check_status": return { installed: false, authenticated: false, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<StatusBar />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain("Antigravity ready");
  expect(probed).toContain("agy");
  expect(probed).not.toContain("claude");

  await act(async () => { agyCatalog = "auth_required"; window.dispatchEvent(new Event("bentobox-harnesses-changed")); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain("Antigravity not signed in");

  await act(async () => { agyCatalog = "timeout"; window.dispatchEvent(new Event("bentobox-harnesses-changed")); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain("Antigravity authentication unavailable");
  await act(async () => root.unmount());
  container.remove();
});
