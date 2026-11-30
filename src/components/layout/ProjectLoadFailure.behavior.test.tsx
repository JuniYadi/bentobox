import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D1] a failed tree load shows an error instead of an empty workspace and can be retried", async () => {
  let attempts = 0;
  const project = { id: 1, name: "Recovered", rootPath: "/repo", isGit: true, createdAt: "" };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": if (++attempts === 1) throw new Error("database unavailable"); return [{ project, sessions: [] }];
        case "project_unassigned_sessions": case "session_list": case "teams_list": case "list_detected_harnesses": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  expect(container.textContent).toContain("database unavailable");
  expect(container.textContent).not.toContain("No projects registered");
  expect(container.textContent).not.toContain("Welcome to BentoBox");
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click());
  expect(attempts).toBe(2);
  expect(container.textContent).toContain("Recovered");
  await act(async () => root.unmount());
  container.remove();
});
