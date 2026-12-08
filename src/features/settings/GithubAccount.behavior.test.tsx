import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

const status = { installed: true, authenticated: true, username: "personal", accounts: ["personal", "work"], message: "ok" };

test("[ADR-0075.D1] a project can pick one of the logged-in gh accounts and Save persists it", async () => {
  let saved: Record<string, unknown> | null = null;
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: Record<string, unknown>) => {
      if (command === "gh_check_status") return status;
      if (command === "project_settings_get") return null;
      if (command === "settings_get") return args?.key === "github.default_account" ? "personal" : null;
      if (command === "teams_list") return [];
      if (command === "project_settings_set") { saved = args?.settings as Record<string, unknown>; return null; }
      if (command === "list_detected_harnesses") return [];
      return null;
    },
  } });
  const { createRoot } = await import("react-dom/client");
  const { ProjectSettingsPopover } = await import("./ProjectSettingsPopover");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<ProjectSettingsPopover projectId={1} isOpen onClose={() => {}} onToggle={() => {}} />));
  const select = container.querySelector<HTMLSelectElement>('select[aria-label="GitHub account"]')!;
  expect([...select.options].map((option) => option.textContent)).toEqual(["Default (personal)", "personal", "work"]);
  await act(async () => { select.value = "work"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
  expect(saved).toMatchObject({ github_account: "work" });
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0075.D2] Settings lists every account and Set as default stores it", async () => {
  const sets: Array<[string, unknown]> = [];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: Record<string, unknown>) => {
      if (command === "settings_set") { sets.push([args?.key as string, args?.value]); return null; }
      if (command === "settings_get") return args?.key === "settings.section" ? "GitHub" : args?.key === "github.default_account" ? "gone" : null;
      if (command === "settings_get_all") return {};
      return null;
    },
  } });
  const { createRoot } = await import("react-dom/client");
  const { SettingsView } = await import("./SettingsView");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<SettingsView onClose={() => {}} checkStatus={async () => status} />));
  await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "GitHub")!.click());
  expect(container.textContent).toContain("personal (active in gh)");
  expect(container.textContent).toContain("work");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("gone is no longer logged in");
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Set work as default"]')!.click());
  expect(sets).toContainEqual(["github.default_account", "work"]);
  expect(container.textContent).toContain("work · default");
  await act(async () => root.unmount());
  container.remove();
});
