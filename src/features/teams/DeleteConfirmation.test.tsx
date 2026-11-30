import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D2] deleting a team requires confirmation and cannot be submitted twice", async () => {
  const response = Promise.withResolvers<void>();
  const invoke = mock(() => response.promise);
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { TeamsSection } = await import("./TeamsSection");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const team = { id: "review", name: "reviewers", role: "review" as const, isDefault: false, steps: [] };
  await act(async () => root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />));
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Delete team reviewers"]')!;
  await act(async () => trigger.click());
  expect(invoke).toHaveBeenCalledTimes(0);
  expect(document.body.textContent).toContain("Existing sessions are preserved");
  await act(async () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!.click());
  expect(invoke).toHaveBeenCalledTimes(0);
  await act(async () => trigger.click());
  const dialog = document.querySelector('[role="alertdialog"]')!;
  const confirm = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Delete")!;
  await act(async () => { confirm.click(); confirm.click(); });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(confirm.disabled).toBe(true);
  expect(trigger.disabled).toBe(true);
  await act(async () => { response.resolve(); await response.promise; });
  expect(container.textContent).not.toContain("reviewers");
  await act(async () => root.unmount());
  container.remove();
});
