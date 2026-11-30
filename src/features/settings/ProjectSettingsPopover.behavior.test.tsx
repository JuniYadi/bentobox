import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0038.D3] an unconfigured project shows inherited defaults and Save persists them", async () => {
  let saved: unknown = null;
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: Record<string, unknown>) => {
      if (command === "project_settings_get") return null;
      if (command === "settings_get") return args?.key === "worktrees.default_opt_in" ? true : "high";
      if (command === "teams_list") return [{ id: "default", name: "Orchestrators", role: "orchestrator", isDefault: true, steps: [] }];
      if (command === "project_settings_set") { saved = args?.settings; return null; }
      if (command === "list_detected_harnesses") return [];
      return null;
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { ProjectSettingsPopover } = await import("./ProjectSettingsPopover");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<ProjectSettingsPopover projectId={1} isOpen onClose={() => {}} onToggle={() => {}} />));
  expect(container.textContent).toContain("Global default (high)");
  expect([...container.querySelectorAll<HTMLSelectElement>('select[aria-label="Default team"] option')].map((option) => option.value)).toContain("default");
  expect(container.textContent).not.toContain("Infrastructure");
  expect(container.textContent).toContain("Global default (Orchestrators)");
  expect(container.querySelector('[role="switch"][aria-label="Worktree isolation by default"]')?.getAttribute("aria-checked")).toBe("true");
  const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save")!;
  await act(async () => save.click());
  expect(saved).toEqual({ harness: null, model: null, effort: null, team: null, worktree: true });
  await act(async () => root.unmount());
  container.remove();
});
