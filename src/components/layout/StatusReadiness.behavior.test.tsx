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
