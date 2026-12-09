import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0051.D1] harness, quota and gh items show an indicator and name, with status in the accessible label", async () => {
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
  expect(container.innerHTML).toContain('aria-label="Claude Code: ready"');
  expect(container.innerHTML).toContain('aria-label="Codex: authentication unavailable"');
  expect(container.innerHTML).toContain('aria-label="omp: unavailable"');
  expect(container.innerHTML).toContain('aria-label="quota: unavailable"');
  expect(container.innerHTML).toContain('aria-label="gh: unavailable"');
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D5] status values show loading until probes resolve", async () => {
  const harnesses = Promise.withResolvers<unknown>();
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return harnesses.promise;
      if (command === "gh_check_status") return { installed: false, authenticated: false, message: "Unavailable" };
      return null;
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { StatusBar } = await import("./StatusBar");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar />));
  expect(container.textContent).toContain("Loading harnesses…");
  expect(container.textContent).toContain("Loading quota…");
  expect(container.textContent).toContain("Checking gh…");
  await act(async () => { harnesses.resolve([]); await harnesses.promise; });
  expect(container.textContent).toContain("Harnesses unavailable");
  expect(container.innerHTML).toContain('aria-label="quota: unavailable"');
  expect(container.innerHTML).toContain('aria-label="gh: unavailable"');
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
  expect(container.innerHTML).toContain('aria-label="gh: @alice"');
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
  const error = container.querySelector('[aria-label="gh: unavailable"]');
  expect(error?.textContent).toBe("gh");
  failed = false;
  await act(async () => window.dispatchEvent(new Event("bentobox-harnesses-changed")));
  expect(container.querySelector('[title="GitHub probe failed"]')).toBeNull();
  expect(container.innerHTML).toContain('aria-label="gh: @alice"');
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
  expect(container.innerHTML).toContain('aria-label="Antigravity: ready"');
  expect(probed).toContain("agy");
  expect(probed).not.toContain("claude");

  await act(async () => { agyCatalog = "auth_required"; window.dispatchEvent(new Event("bentobox-harnesses-changed")); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.innerHTML).toContain('aria-label="Antigravity: not signed in"');

  await act(async () => { agyCatalog = "timeout"; window.dispatchEvent(new Event("bentobox-harnesses-changed")); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.innerHTML).toContain('aria-label="Antigravity: authentication unavailable"');
  await act(async () => root.unmount());
  container.remove();
});
