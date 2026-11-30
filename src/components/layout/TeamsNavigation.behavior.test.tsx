import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D1] sidebar team controls open the Teams settings section even when settings is already open", async () => {
  const team = { id: "review", name: "reviewers", role: "review", isDefault: false, steps: [] };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": case "project_unassigned_sessions": case "session_list": case "list_detected_harnesses": return [];
        case "teams_list": return [team];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  window.history.replaceState(null, "", "/");
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Manage teams")!.click());
  expect(container.querySelector('section[aria-label="Teams"]')).not.toBeNull();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>("nav button")].find((button) => button.textContent === "Harnesses")!.click());
  expect(container.querySelector('section[aria-label="Teams"]')).toBeNull();
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "reviewers")!.click());
  expect(container.querySelector('section[aria-label="Teams"]')).not.toBeNull();
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Settings ⌘,"))!.click());
  expect(window.location.hash).toBe("#harnesses");
  expect(container.querySelector('section[aria-label="Teams"]')).toBeNull();
  expect([...container.querySelectorAll<HTMLButtonElement>("nav button")].find((button) => button.textContent === "Harnesses")?.getAttribute("aria-current")).toBe("page");
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Manage teams")!.click());
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.getAttribute("aria-label") === "Close settings")!.click());
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Settings ⌘,"))!.click());
  expect(container.querySelector('section[aria-label="Teams"]')).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});
