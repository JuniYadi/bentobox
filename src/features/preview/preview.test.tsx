import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const openUrlMock = mock(async (_url: string) => {});
mock.module("@tauri-apps/plugin-opener", () => ({
  openUrl: openUrlMock,
}));

const { createRoot } = await import("react-dom/client");
const { isPreviewableUrl, previewWebviewLabel } = await import("./api");
const { registerWebPreviewLinkHandler, routeWebPreviewLink } = await import("./links");
const { registerGitHubLinkHandler } = await import("../github/links");
const { Markdown } = await import("../../components/markdown/Markdown");

let container: HTMLDivElement;
let root: Root;

describe("[ADR-0090] Web preview link routing and context menu", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    openUrlMock.mockClear();
  });

  afterAll(() => GlobalRegistrator.unregister());

  test("validates previewable URLs and generates stable webview labels", () => {
    expect(isPreviewableUrl("http://localhost:3000")).toBe(true);
    expect(isPreviewableUrl("https://example.com/docs")).toBe(true);
    expect(isPreviewableUrl("mailto:test@example.com")).toBe(false);
    expect(isPreviewableUrl("src/App.tsx")).toBe(false);

    const a = previewWebviewLabel("preview:https://example.com");
    const b = previewWebviewLabel("preview:https://example.com");
    expect(a).toBe(b);
    expect(a).toMatch(/^preview-[a-z0-9]+$/);
  });

  test("left-clicking non-GitHub URL opens right-panel preview instead of external browser", async () => {
    const opened: string[] = [];
    const unregisterPreview = registerWebPreviewLinkHandler((url) => {
      opened.push(url);
      return true;
    });
    const unregisterGitHub = registerGitHubLinkHandler(async () => false);

    await act(async () =>
      root.render(<Markdown source="Check [local app](http://localhost:5173/dashboard) for details." />),
    );
    const link = container.querySelector("a")!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(opened).toEqual(["http://localhost:5173/dashboard"]);
    expect(openUrlMock).not.toHaveBeenCalled();

    unregisterPreview();
    unregisterGitHub();
  });

  test("GitHub PR URL still routes through GitHub handler before web preview", async () => {
    const previewOpened: string[] = [];
    const githubOpened: string[] = [];
    const unregisterPreview = registerWebPreviewLinkHandler((url) => {
      previewOpened.push(url);
      return true;
    });
    const unregisterGitHub = registerGitHubLinkHandler(async (link) => {
      githubOpened.push(`${link.owner}/${link.repo}#${link.number}`);
      return true;
    });

    await act(async () =>
      root.render(<Markdown source="See [PR #12](https://github.com/acme/app/pull/12)." />),
    );
    const link = container.querySelector("a")!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(githubOpened).toEqual(["acme/app#12"]);
    expect(previewOpened).toEqual([]);
    expect(openUrlMock).not.toHaveBeenCalled();

    unregisterPreview();
    unregisterGitHub();
  });

  test("right-clicking a URL offers Open in External Browser and calls openUrl", async () => {
    const unregisterPreview = registerWebPreviewLinkHandler(() => true);
    await act(async () =>
      root.render(<Markdown source="Visit [Example](https://example.com)." />),
    );

    const link = container.querySelector("a")!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await Promise.resolve();
    });

    const items = Array.from(document.body.querySelectorAll('[data-slot="context-menu-item"]'));
    const externalItem = items.find((el) => el.textContent?.includes("Open in External Browser"));
    expect(externalItem).toBeDefined();

    await act(async () => {
      externalItem!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(openUrlMock).toHaveBeenCalledWith("https://example.com");
    unregisterPreview();
  });

  test("routeWebPreviewLink returns false when no handler is registered", () => {
    expect(routeWebPreviewLink("https://example.com")).toBe(false);
  });
});
