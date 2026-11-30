import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { WorktreesSection as SectionType } from "./WorktreesSection";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Install the IPC mock before loading the component.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ WorktreesSection: Section } = await import("./WorktreesSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0030.D4] prune is disabled when all managed worktrees are active", async () => {
  ipc.handler = async (command) => {
    if (command === "project_list") return [{ id: 1, name: "repo", rootPath: "/repo", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return [{ path: "/wt/active", branch: "bentobox/active" }];
    if (command === "workspace_prune_candidates") return [];
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const button = Array.from(node.querySelectorAll("button")).find((item) => item.textContent === "Prune inactive worktrees")!;
  expect(button.disabled).toBe(true);
  expect(button.title).toContain("No inactive worktrees");
  await act(async () => root.unmount()); node.remove();
});
