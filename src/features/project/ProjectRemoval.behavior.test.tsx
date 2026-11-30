import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D6] removing a project asks for confirmation and explains that files remain", async () => {
  let present = true;
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, createdAt: "" };
  const invoke = mock(async (command: string) => {
    switch (command) {
      case "project_tree": return present ? [{ project, sessions: [] }] : [];
      case "project_unassigned_sessions": case "session_list": case "teams_list": case "list_detected_harnesses": return [];
      case "project_remove": present = false; return null;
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
  await act(async () => root.render(<App />));
  const row = [...container.querySelectorAll("button")].find((button) => button.textContent === "Project")!;
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Remove from BentoBox…")!.click());
  expect(document.body.textContent).toContain("Files on disk will not be deleted");
  await act(async () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!.click());
  expect(invoke.mock.calls.some(([command]) => command === "project_remove")).toBe(false);
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Remove from BentoBox…")!.click());
  await act(async () => [...document.querySelectorAll('[role="alertdialog"] button')].find((button) => button.textContent === "Remove")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(invoke.mock.calls.filter(([command]) => command === "project_remove")).toHaveLength(1);
  expect(container.textContent).toContain("Welcome to BentoBox");
  await act(async () => root.unmount());
  container.remove();
});
