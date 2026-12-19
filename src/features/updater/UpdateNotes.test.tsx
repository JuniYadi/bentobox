import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";

GlobalRegistrator.register();

let openedUrls: string[] = [];
const originalFetch = globalThis.fetch;
mock.module("@tauri-apps/plugin-opener", () => ({ openUrl: async (url: string) => { openedUrls.push(url); } }));

const { UpdateNotes } = await import("./UpdateNotes");

let createRoot: typeof CreateRoot;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  ({ createRoot } = await import("react-dom/client"));
});
afterEach(() => {
  openedUrls = [];
  globalThis.fetch = originalFetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  GlobalRegistrator.unregister();
});

const button = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!;

const SAMPLE_CHANGELOG = [
  "# Changelog",
  "",
  "## [0.2.0] - 2026-12-19",
  "",
  "- latest change",
  "",
  "## [0.1.0] - 2026-12-10",
  "",
  "- intermediate change",
  "",
  "## [0.0.5] - 2026-12-01",
  "",
  "- current change",
  "",
  "## [0.0.4] - 2026-11-20",
  "",
  "- older change",
].join("\n");

describe("UpdateNotes", () => {
  test("shows all versions between current and new, full changelog tab, and external links", async () => {
    globalThis.fetch = (async () => new Response(SAMPLE_CHANGELOG, { status: 200 })) as unknown as typeof fetch;

    const node = document.createElement("div");
    document.body.appendChild(node);
    const root = createRoot(node);

    await act(async () => {
      root.render(<UpdateNotes currentVersion="0.0.5" version="0.2.0" body="- latest only" />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(node.textContent).toContain("What's new (2)");
    expect(node.textContent).toContain("Showing changes across 2 versions between v0.0.5 and v0.2.0.");
    expect(node.textContent).toContain("latest change");
    expect(node.textContent).toContain("intermediate change");
    expect(node.textContent).not.toContain("older change");

    await act(async () => { button(node, "Full changelog").click(); });
    expect(node.textContent).toContain("older change");

    await act(async () => { button(node, "Compare v0.0.5…v0.2.0").click(); });
    await act(async () => { button(node, "CHANGELOG.md").click(); });
    expect(openedUrls).toEqual([
      "https://github.com/JuniYadi/bentobox/compare/v0.0.5...v0.2.0",
      "https://github.com/JuniYadi/bentobox/blob/main/CHANGELOG.md",
    ]);

    await act(async () => { root.unmount(); });
    node.remove();
  });

  test("falls back to release body and GitHub link when changelog fetch fails", async () => {
    globalThis.fetch = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;

    const node = document.createElement("div");
    document.body.appendChild(node);
    const root = createRoot(node);

    await act(async () => {
      root.render(<UpdateNotes currentVersion="0.0.5" version="0.2.0" body="- fallback release note" />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(node.textContent).toContain("fallback release note");

    await act(async () => { button(node, "Full changelog").click(); });
    expect(node.textContent).toContain("Could not load CHANGELOG.md right now.");

    await act(async () => { button(node, "Open CHANGELOG.md on GitHub").click(); });
    expect(openedUrls).toEqual(["https://github.com/JuniYadi/bentobox/blob/main/CHANGELOG.md"]);

    await act(async () => { root.unmount(); });
    node.remove();
  });
});
