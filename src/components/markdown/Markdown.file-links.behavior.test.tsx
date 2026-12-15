import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const tauriCore = await import("@tauri-apps/api/core");

mock.module("@tauri-apps/api/core", () => ({
  ...tauriCore,
  invoke: async (command: string, args?: Record<string, unknown>) => {
    if (command === "search_files" && args?.query === "0080-member-based-teams-personas-and-handoffs.md") {
      return ["docs/adr/0080-member-based-teams-personas-and-handoffs.md"];
    }
    return [];
  },
}));
mock.module("@tauri-apps/plugin-opener", () => ({ openUrl: async () => {} }));

const { createRoot } = await import("react-dom/client");
const { Markdown } = await import("./Markdown");
const { registerFileLinkHandler, routeFileLink } = await import("../../features/files/links");
const { RightPanel } = await import("../layout/RightPanel");

afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0068.D6] Markdown file links in lists, paragraphs, and inline code with line numbers route clean file paths", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const routed: string[] = [];
  const unregister = registerFileLinkHandler((path) => { routed.push(path); return true; });

  await act(async () => root.render(
    <Markdown source={"- Updated docs/adr/STATUS.md and `src/App.tsx:42`\n\nSee 0080-member-based-teams-personas-and-handoffs.md#L10"} />,
  ));

  const buttons = [...container.querySelectorAll("button")];
  const statusBtn = buttons.find((b) => b.textContent === "docs/adr/STATUS.md");
  const appBtn = buttons.find((b) => b.textContent === "src/App.tsx:42");
  const adrBtn = buttons.find((b) => b.textContent === "0080-member-based-teams-personas-and-handoffs.md#L10");
  expect(statusBtn).toBeDefined();
  expect(appBtn).toBeDefined();
  expect(adrBtn).toBeDefined();

  await act(async () => statusBtn!.click());
  await act(async () => appBtn!.click());
  await act(async () => adrBtn!.click());

  expect(routed).toEqual([
    "docs/adr/STATUS.md",
    "src/App.tsx",
    "0080-member-based-teams-personas-and-handoffs.md",
  ]);
  unregister();
  await act(async () => root.unmount());
});

test("RightPanel file link handler strips file:// URLs and resolves bare filenames via searchFiles", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const opened: string[] = [];

  await act(async () => root.render(
    <RightPanel
      projectPath="/repo"
      onOpenFile={(path) => { opened.push(path); }}
    />,
  ));

  await act(async () => {
    expect(routeFileLink("file:///repo/docs/adr/STATUS.md:12")).toBe(true);
    expect(routeFileLink("0080-member-based-teams-personas-and-handoffs.md")).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
  });

  expect(opened).toEqual([
    "docs/adr/STATUS.md",
    "docs/adr/0080-member-based-teams-personas-and-handoffs.md",
  ]);
  await act(async () => root.unmount());
});

test("[ADR-0068.D6] Markdown preserves file:// links, absolute paths, and inline file:// code while still sanitizing javascript: links", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const routed: string[] = [];
  const unregister = registerFileLinkHandler((path) => { routed.push(path); return true; });

  await act(async () => root.render(
    <Markdown
      source={[
        "Review [ADR-0080](file:///repo/docs/adr/0080.md#L10) and [bad](javascript:alert(1)).",
        "Created /repo/docs/adr/STATUS.md and file:///repo/docs/adr/0081.md and `file:///repo/docs/adr/0082.md`.",
      ].join("\n\n")}
    />,
  ));

  const links = [...container.querySelectorAll("a")];
  const adrLink = links.find((a) => a.textContent === "ADR-0080");
  const badLink = links.find((a) => a.textContent === "bad");
  expect(adrLink?.getAttribute("href")).toBe("file:///repo/docs/adr/0080.md#L10");
  expect(badLink?.getAttribute("href")).toBe("");

  const buttons = [...container.querySelectorAll("button")];
  const absBtn = buttons.find((b) => b.textContent === "/repo/docs/adr/STATUS.md");
  const fileTextBtn = buttons.find((b) => b.textContent === "file:///repo/docs/adr/0081.md");
  const fileCodeBtn = buttons.find((b) => b.textContent === "file:///repo/docs/adr/0082.md");
  expect(absBtn).toBeDefined();
  expect(fileTextBtn).toBeDefined();
  expect(fileCodeBtn).toBeDefined();

  await act(async () => adrLink!.click());
  await act(async () => badLink!.click());
  await act(async () => absBtn!.click());
  await act(async () => fileTextBtn!.click());
  await act(async () => fileCodeBtn!.click());

  expect(routed).toEqual([
    "file:///repo/docs/adr/0080.md#L10",
    "/repo/docs/adr/STATUS.md",
    "file:///repo/docs/adr/0081.md",
    "file:///repo/docs/adr/0082.md",
  ]);
  unregister();
  await act(async () => root.unmount());
});

test("[ADR-0068.D6] RightPanel resolves worktree file:// paths against workspacePath and rejects traversal outside roots", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const opened: Array<{ path: string; root?: string }> = [];

  await act(async () => root.render(
    <RightPanel
      projectPath="/repo"
      workspacePath="/repo/.bentobox/worktrees/feat-adr"
      onOpenFile={(path, targetRoot) => { opened.push({ path, root: targetRoot }); }}
    />,
  ));

  await act(async () => {
    expect(routeFileLink("file:///repo/.bentobox/worktrees/feat-adr/docs/adr/0080.md#L10")).toBe(true);
    expect(routeFileLink("file:///other/secret.md")).toBe(false);
    expect(routeFileLink("../secret.md")).toBe(false);
  });

  expect(opened).toEqual([
    { path: "docs/adr/0080.md", root: "/repo/.bentobox/worktrees/feat-adr" },
  ]);
  await act(async () => root.unmount());
});
