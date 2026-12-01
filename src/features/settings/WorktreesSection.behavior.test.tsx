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

test("[ADR-0030.D4] worktree inventory shows measured disk usage and unavailable measurements", async () => {
  const pending = Promise.withResolvers<number | null>();
  ipc.handler = async (command, args) => {
    if (command === "project_list") return [{ id: 1, name: "repo", rootPath: "/repo", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return [{ path: "/wt/a", branch: "a" }, { path: "/wt/b", branch: "b" }, { path: "/wt/c", branch: "c" }, { path: "/wt/d", branch: "d" }, { path: "/wt/e", branch: "e" }];
    if (command === "workspace_prune_candidates") return [];
    if (command === "worktree_disk_usage") {
      if (args?.path === "/wt/a") return pending.promise;
      if (args?.path === "/wt/b") return 0;
      if (args?.path === "/wt/c") return null;
      if (args?.path === "/wt/e") return 2048;
      throw new Error("measurement failed");
    }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(node.textContent).toContain("a — Loading disk usage");
  expect(node.textContent).toContain("b — Loading disk usage");
  await act(async () => { pending.resolve(1024); });
  expect(node.textContent).toContain("a — Disk usage: 1 KiB");
  expect(node.textContent).toContain("b — Disk usage: 0 B");
  expect(node.textContent).toContain("c — Disk usage unavailable");
  expect(node.textContent).toContain("d — Disk usage error: Error: measurement failed");
  expect(node.textContent).toContain("e — Disk usage: 2 KiB");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] disk usage requests are sequential and canceled inventories start no more walks", async () => {
  const first = Promise.withResolvers<number | null>();
  const requests: string[] = [];
  ipc.handler = async (command, args) => {
    if (command === "project_list") return [{ id: 1, name: "first", rootPath: "/first", isGit: true }, { id: 2, name: "second", rootPath: "/second", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return args?.repoPath === "/first" ? [{ path: "/wt/first-a", branch: "first-a" }, { path: "/wt/first-b", branch: "first-b" }] : [{ path: "/wt/second", branch: "second" }];
    if (command === "workspace_prune_candidates") return [];
    if (command === "worktree_disk_usage") {
      requests.push(`${args?.repoPath}:${args?.path}`);
      return args?.path === "/wt/first-a" ? first.promise : 2048;
    }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(requests).toEqual(["/first:/wt/first-a"]);
  const select = node.querySelector<HTMLSelectElement>('select[aria-label="Worktree project"]')!;
  await act(async () => { select.value = "/second"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(requests).toEqual(["/first:/wt/first-a", "/second:/wt/second"]);
  await act(async () => { first.resolve(1024); });
  expect(requests).toEqual(["/first:/wt/first-a", "/second:/wt/second"]);
  expect(node.textContent).toContain("second — Disk usage: 2 KiB");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] a late disk measurement cannot replace the selected project's usage", async () => {
  const old = Promise.withResolvers<number | null>();
  ipc.handler = async (command, args) => {
    if (command === "project_list") return [{ id: 1, name: "first", rootPath: "/first", isGit: true }, { id: 2, name: "second", rootPath: "/second", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return [{ path: "/wt/shared", branch: "task" }];
    if (command === "workspace_prune_candidates") return [];
    if (command === "worktree_disk_usage") return args?.repoPath === "/first" ? old.promise : 2048;
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const select = node.querySelector<HTMLSelectElement>('select[aria-label="Worktree project"]')!;
  await act(async () => { select.value = "/second"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(node.textContent).toContain("task — Disk usage: 2 KiB");
  await act(async () => { old.resolve(1024); });
  expect(node.textContent).toContain("task — Disk usage: 2 KiB");
  await act(async () => root.unmount()); node.remove();
});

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
  let confirmed: unknown;
  ipc.handler = async (command, args) => {
    if (command === "project_list") return [{ id: 1, name: "repo", rootPath: "/repo", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees") return pruned ? [{ path: "/wt/b-blocked", branch: "bentobox/b-blocked" }] : [{ path: "/wt/a-first", branch: "bentobox/a-first" }, { path: "/wt/b-blocked", branch: "bentobox/b-blocked" }, { path: "/wt/c-last", branch: "bentobox/c-last" }];
    if (command === "workspace_prune_candidates") return pruned ? [{ path: "/wt/b-blocked", branch: "bentobox/b-blocked", instance: "b" }] : [{ path: "/wt/a-first", branch: null, instance: "a" }, { path: "/wt/b-blocked", branch: null, instance: "b" }, { path: "/wt/c-last", branch: null, instance: "c" }];
    if (command === "workspace_prune_worktrees") { confirmed = args?.confirmed; pruned = true; return { removed: ["/wt/a-first", "/wt/c-last"], failures: [{ path: "/wt/b-blocked", error: "worktree has ignored files; preserved at /wt/b-blocked" }] }; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const find = (label: string) => Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === label)!;
  await act(async () => { find("Prune inactive worktrees").click(); });
  expect(document.body.textContent).toContain("failed tasks can be retried");
  expect(document.body.textContent).toContain("queued, running, review, and failed tasks are kept");
  expect(document.body.textContent).toContain("/wt/a-first");
  expect(document.body.textContent).toContain("/wt/b-blocked");
  await act(async () => { find("Prune").click(); });
  expect(confirmed).toEqual([{ path: "/wt/a-first", instance: "a" }, { path: "/wt/b-blocked", instance: "b" }, { path: "/wt/c-last", instance: "c" }]);
  const status = node.querySelector('[role="status"]')!.textContent!;
  expect(status).toContain("Pruned 2 worktrees.");
  expect(status).toContain("/wt/a-first");
  expect(status).toContain("/wt/c-last");
  const alert = node.querySelector('[role="alert"]')!.textContent!;
  expect(alert).toContain("1 worktree was not pruned.");
  expect(alert).toContain("/wt/b-blocked: worktree has ignored files");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] confirmation keeps the original repository and instances when inventory changes", async () => {
  let request: Record<string, unknown> | undefined;
  ipc.handler = async (command, args) => {
    if (command === "project_list") return [{ id: 1, name: "first", rootPath: "/first", isGit: true }, { id: 2, name: "second", rootPath: "/second", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees" || command === "workspace_prune_candidates") return args?.repoPath === "/first"
      ? [{ path: "/wt/first", branch: "bentobox/first", instance: "first-token" }]
      : [{ path: "/wt/second", branch: "bentobox/second", instance: "second-token" }];
    if (command === "workspace_prune_worktrees") { request = args; return { removed: [], failures: [] }; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  await act(async () => { Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === "Prune inactive worktrees")!.click(); });
  const select = node.querySelector<HTMLSelectElement>('select[aria-label="Worktree project"]')!;
  await act(async () => { select.value = "/second"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === "Prune")!.click(); });
  expect(request).toEqual({ repoPath: "/first", confirmed: [{ path: "/wt/first", instance: "first-token" }] });
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D4] a replaced worktree is reported as not pruned", async () => {
  ipc.handler = async (command) => {
    if (command === "project_list") return [{ id: 1, name: "repo", rootPath: "/repo", isGit: true }];
    if (command === "settings_get_all") return {};
    if (command === "list_worktrees" || command === "workspace_prune_candidates") return [{ path: "/wt/task", branch: "bentobox/task", instance: "old-token" }];
    if (command === "workspace_prune_worktrees") return { removed: [], failures: [{ path: "/wt/task", error: "Worktree replaced since confirmation" }] };
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  await act(async () => { Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === "Prune inactive worktrees")!.click(); });
  await act(async () => { Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === "Prune")!.click(); });
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("/wt/task: Worktree replaced since confirmation");
  await act(async () => root.unmount()); node.remove();
});
