import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register();
import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Onboarding } from "./Onboarding";

afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D1] onboarding displays detected harnesses and invokes project and settings actions", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let additions = 0;
  let settings = 0;
  const harnesses = [{ capabilities: { harness_id: "claude", display_name: "Claude Code", executable: "claude", transport: "acp" as const, transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "/bin/claude", runnable: true, launch_note: null }];
  await act(async () => root.render(<Onboarding harnesses={harnesses} loading={false} harnessesError={null} onRetryHarnesses={() => {}} adding={false} error={null} onAddProject={() => additions++} onSettings={() => settings++} />));
  expect(container.textContent).toContain("✓ Claude Code ready");
  expect(container.textContent).toContain("⚠ Codex unavailable");
  expect(container.textContent).toContain("⚠ Antigravity unavailable");
  const buttons = [...container.querySelectorAll("button")];
  await act(async () => { buttons.find((button) => button.textContent === "Add project")!.click(); buttons.find((button) => button.textContent === "Settings")!.click(); });
  expect(additions).toBe(1);
  expect(settings).toBe(1);
  await act(async () => root.unmount());
  container.remove();
});
