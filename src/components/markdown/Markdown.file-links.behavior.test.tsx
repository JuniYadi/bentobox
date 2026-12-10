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
