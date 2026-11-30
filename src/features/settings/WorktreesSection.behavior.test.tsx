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

test("[ADR-0030.D4] a prune that removes some worktrees and fails on one shows both outcomes", async () => {
  let pruned = false;
  ipc.handler = async (command) => {
    if (command === "project_list") return [{ id: 1, name: "repo", rootPath: "/repo", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return pruned ? [{ path: "/wt/b-blocked", branch: "bentobox/b-blocked" }] : [{ path: "/wt/a-first", branch: "bentobox/a-first" }, { path: "/wt/b-blocked", branch: "bentobox/b-blocked" }, { path: "/wt/c-last", branch: "bentobox/c-last" }];
    if (command === "workspace_prune_candidates") return pruned ? [{ path: "/wt/b-blocked", branch: "bentobox/b-blocked" }] : [{ path: "/wt/a-first", branch: null }, { path: "/wt/b-blocked", branch: null }, { path: "/wt/c-last", branch: null }];
    if (command === "workspace_prune_worktrees") { pruned = true; return { removed: ["/wt/a-first", "/wt/c-last"], failures: [{ path: "/wt/b-blocked", error: "worktree has ignored files; preserved at /wt/b-blocked" }] }; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const find = (label: string) => Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === label)!;
  await act(async () => { find("Prune inactive worktrees").click(); });
  await act(async () => { find("Prune").click(); });
  const status = node.querySelector('[role="status"]')!.textContent!;
  expect(status).toContain("Pruned 2 worktrees.");
  expect(status).toContain("/wt/a-first");
  expect(status).toContain("/wt/c-last");
  const alert = node.querySelector('[role="alert"]')!.textContent!;
  expect(alert).toContain("1 worktree was not pruned.");
  expect(alert).toContain("/wt/b-blocked: worktree has ignored files");
  await act(async () => root.unmount()); node.remove();
});
