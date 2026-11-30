import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D1] onboarding settings opens harness settings even after visiting teams", async () => {
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": case "project_unassigned_sessions": case "session_list": case "teams_list": case "list_detected_harnesses": case "harness_settings_list": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  window.history.replaceState(null, "", "#teams");
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  const onboarding = container.querySelector('[aria-label="Welcome to BentoBox"]')!;
  await act(async () => [...onboarding.querySelectorAll("button")].find((button) => button.textContent === "Settings")!.click());
  expect(window.location.hash).toBe("#harnesses");
  expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("Harnesses");
  await act(async () => root.unmount());
  container.remove();
});
