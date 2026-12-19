import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { Update } from "@tauri-apps/plugin-updater";
import { ipc } from "../settings/test-ipc";

GlobalRegistrator.register();

let downloads = 0;
let running = 0;
let openedUrls: string[] = [];
const originalFetch = globalThis.fetch;
mock.module("@tauri-apps/plugin-updater", () => ({ Update: class {}, check: async () => null }));
mock.module("@tauri-apps/plugin-process", () => ({ relaunch: async () => {} }));
mock.module("@tauri-apps/plugin-opener", () => ({ openUrl: async (url: string) => { openedUrls.push(url); } }));

// Exception: the dialog's installer must load after the Tauri modules are mocked.
const { installUpdate } = await import("./api");
const { UpdateDialog } = await import("./UpdateDialog");

let createRoot: typeof CreateRoot;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  ({ createRoot } = await import("react-dom/client"));
  globalThis.fetch = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
});
afterEach(() => {
  downloads = 0;
  running = 0;
  openedUrls = [];
  ipc.handler = async () => null;
  globalThis.fetch = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  GlobalRegistrator.unregister();
});

const update = { version: "0.2.0", currentVersion: "0.0.5", body: "## Fixes\n- **one** fix\n- two", downloadAndInstall: async () => { downloads++; } } as unknown as Update;

async function mount(props: { error?: string | null } = {}) {
  ipc.handler = async (command) => { if (command === "runner_running_count") return running; throw new Error(`Unexpected command ${command}`); };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  let error: string | null = props.error ?? null;
  const calls = { later: 0, skip: 0 };
  const render = async () => act(async () => {
    root.render(<UpdateDialog update={update} open installing={false} progress={null} error={error} onLater={() => { calls.later++; }} onSkip={() => { calls.skip++; }}
      onInstall={() => { void installUpdate(update, () => {}).catch((cause: Error) => { error = cause.message; void render(); }); }} />);
  });
  await render();
  return { calls, close: async () => { await act(async () => root.unmount()); node.remove(); } };
}
const button = (label: string) => Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent === label)!;

describe("[ADR-0013.D6] UpdateDialog", () => {
  test("shows the versions and markdown release notes with the three choices", async () => {
    const view = await mount();
    expect(document.body.textContent).toContain("Version 0.2.0 is available (you have 0.0.5).");
    const markdown = document.body.querySelector("article.markdown");
    expect(markdown).not.toBeNull();
    expect(markdown?.querySelector("h2")?.textContent).toBe("Fixes");
    expect(Array.from(markdown?.querySelectorAll("li") ?? []).map((item) => item.textContent)).toEqual(["one fix", "two"]);
    expect(markdown?.querySelector("strong")?.textContent).toBe("one");
    expect(markdown?.parentElement?.className).toContain("overflow-y-auto");
    for (const label of ["Install and restart", "Later", "Skip this version"]) expect(button(label)).toBeDefined();
    await act(async () => { button("Later").click(); });
    await act(async () => { button("Skip this version").click(); });
    expect(view.calls).toEqual({ later: 1, skip: 1 });
    await view.close();
  });

  test("Install and restart installs the update", async () => {
    const view = await mount();
    await act(async () => { button("Install and restart").click(); });
    expect(downloads).toBe(1);
    await view.close();
  });

  test("an install refused while agents run is shown in an alert and nothing is downloaded", async () => {
    running = 2;
    const view = await mount();
    await act(async () => { button("Install and restart").click(); });
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("2 agent tasks are still running");
    expect(downloads).toBe(0);
    await view.close();
  });
});
