import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { SettingsView as SettingsViewType } from "./SettingsView";
import type { createRoot as CreateRoot, Root } from "react-dom/client";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const writes: Array<[string, unknown]> = [];
let SettingsView: typeof SettingsViewType;
let createRoot: typeof CreateRoot;
let root: Root;
let container: HTMLDivElement;
// Load after installing module mocks so navigation is tested without backend calls.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ SettingsView } = await import("./SettingsView")); });
afterAll(() => { GlobalRegistrator.unregister(); });
afterEach(() => { ipc.handler = async () => null; });

describe("[ADR-0030.D1] settings navigation", () => {
  test("unknown fragments select Teams, selecting a section persists it and Back returns", async () => {
    ipc.handler = async (command, args) => {
      if (command === "settings_get") return "Teams";
      if (command === "settings_set") { writes.push([String(args?.key), args?.value]); return null; }
      if (command === "settings_get_all") return {};
      return [];
    };
    window.history.replaceState(null, "", "#unknown");
    container = document.createElement("div"); document.body.appendChild(container);
    root = createRoot(container);
    let closed = false;
    await act(async () => { root.render(<SettingsView onClose={() => { closed = true; }} checkStatus={async () => ({ installed: false, authenticated: false, message: "" })} />); });
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("Teams");
    const harnesses = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Harnesses")!;
    await act(async () => { harnesses.click(); });
    expect(window.location.hash).toBe("#harnesses");
    expect(writes).toContainEqual(["settings.section", "Harnesses"]);
    expect(container.textContent).toContain("Installed harnesses");
    await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Back to session")!.click(); });
    expect(closed).toBe(true);
    await act(async () => root.unmount()); container.remove();
  });
  test("Back is disabled when no session exists and restores a previous session when available", async () => {
    ipc.handler = async (command) => command === "settings_get_all" ? {} : [];
    window.history.replaceState(null, "", "#teams");
    const element = document.createElement("div"); document.body.appendChild(element);
    const view = createRoot(element); let returned = false;
    const checkStatus = async () => ({ installed: false, authenticated: false, message: "" });
    await act(async () => { view.render(<SettingsView hasPreviousSession={false} onClose={() => { returned = true; }} checkStatus={checkStatus} />); });
    const back = Array.from(element.querySelectorAll("button")).find((button) => button.textContent === "Back to session")!;
    expect(back.disabled).toBe(true);
    await act(async () => { back.click(); });
    expect(returned).toBe(false);
    await act(async () => { view.render(<SettingsView hasPreviousSession onClose={() => { returned = true; }} checkStatus={checkStatus} />); });
    expect(back.disabled).toBe(false);
    await act(async () => { back.click(); });
    expect(returned).toBe(true);
    await act(async () => view.unmount()); element.remove();
  });
  test("restores a saved section and reflects it in the fragment", async () => {
    ipc.handler = async (command) => command === "settings_get" ? "GitHub" : command === "settings_get_all" ? {} : [];
    window.history.replaceState(null, "", window.location.pathname);
    const element = document.createElement("div"); document.body.appendChild(element);
    const view = createRoot(element);
    await act(async () => { view.render(<SettingsView onClose={() => {}} checkStatus={async () => ({ installed: false, authenticated: false, message: "" })} />); });
    expect(element.querySelector('[aria-current="page"]')?.textContent).toBe("GitHub");
    expect(window.location.hash).toBe("#github");
    await act(async () => view.unmount()); element.remove();
  });
  test("shows a description appropriate to each settings section", async () => {
    ipc.handler = async (command) => command === "settings_get_all" ? {} : [];
    window.history.replaceState(null, "", "#teams");
    const element = document.createElement("div"); document.body.appendChild(element);
    const view = createRoot(element);
    await act(async () => { view.render(<SettingsView onClose={() => {}} checkStatus={async () => ({ installed: false, authenticated: false, message: "" })} />); });
    const descriptions: Record<string, string> = {
      General: "Personalize your workspace and app preferences.",
      Harnesses: "Agent CLIs BentoBox can start.",
      Teams: "Configure roles and ordered model fallbacks for your agents.",
      Routing: "Set routing and approval preferences for your agents.",
      Updates: "Manage application updates.",
      GitHub: "Connect your workflow using the GitHub CLI.",
      Worktrees: "Control isolated working directories and cleanup.",
      Keybindings: "Find and customize keyboard shortcuts.",
    };
    for (const [section, description] of Object.entries(descriptions)) {
      await act(async () => { Array.from(element.querySelectorAll<HTMLButtonElement>("nav button")).find((button) => button.textContent === section)!.click(); });
      expect(element.querySelector("main h1")?.parentElement?.textContent).toContain(description);
    }
    await act(async () => view.unmount()); element.remove();
  });
  test("[ADR-0030.D1] GitHub navigation waits for its initial CLI status", async () => {
    ipc.handler = async (command) => command === "settings_get_all" ? {} : [];
    window.history.replaceState(null, "", "#teams");
    const pending = Promise.withResolvers<{ installed: boolean; authenticated: boolean; message: string }>();
    const checkStatus = () => pending.promise;
    const element = document.createElement("div"); document.body.appendChild(element);
    const view = createRoot(element);
    await act(async () => { view.render(<SettingsView onClose={() => {}} checkStatus={checkStatus} />); });
    const github = Array.from(element.querySelectorAll<HTMLButtonElement>("nav button")).find((button) => button.textContent === "GitHub")!;
    expect(github.disabled).toBe(true); expect(github.title).toContain("Checking");
    await act(async () => { pending.resolve({ installed: false, authenticated: false, message: "not installed" }); });
    expect(github.disabled).toBe(false);
    await act(async () => view.unmount()); element.remove();
  });
  test("[ADR-0030.D4] GitHub status failure and retry preserve preferences and gate configuration", async () => {
    const writes: Array<Record<string, unknown> | undefined> = [];
    ipc.handler = async (command, args) => {
      if (command === "settings_get_all") return { "github.default_repository": "owner/repo", "github.default_state": "closed", "github.assigned_to_me": true };
      if (command === "settings_set") { writes.push(args); return null; }
      return [];
    };
    window.history.replaceState(null, "", "#github");
    let pending = Promise.withResolvers<{ installed: boolean; authenticated: boolean; message: string }>();
    let calls = 0;
    const checkStatus = () => ++calls === 1 ? Promise.reject(new Error("probe failed")) : pending.promise;
    const element = document.createElement("div"); document.body.appendChild(element);
    const view = createRoot(element);
    await act(async () => { view.render(<SettingsView onClose={() => {}} checkStatus={checkStatus} />); });
    const input = element.querySelector<HTMLInputElement>('input[aria-label="Default repository"]')!;
    expect(input.disabled).toBe(true); expect(input.value).toBe("owner/repo");
    expect(element.textContent).toContain("GitHub status unavailable: probe failed");
    await act(async () => { Array.from(element.querySelectorAll("button")).find((button) => button.textContent === "Re-check GitHub CLI")!.click(); });
    expect(element.textContent).toContain("Checking GitHub CLI"); expect(input.disabled).toBe(true);
    await act(async () => { pending.resolve({ installed: false, authenticated: false, message: "not installed" }); });
    expect(element.textContent).toContain("GitHub CLI unavailable"); expect(input.disabled).toBe(true);
    pending = Promise.withResolvers<{ installed: boolean; authenticated: boolean; message: string }>();
    await act(async () => { Array.from(element.querySelectorAll("button")).find((button) => button.textContent === "Re-check GitHub CLI")!.click(); });
    await act(async () => { pending.resolve({ installed: true, authenticated: true, message: "signed in" }); });
    expect(input.disabled).toBe(false); expect(input.value).toBe("owner/repo");
    expect(element.querySelector("select")!.value).toBe("closed");
    expect(element.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    expect(writes.filter((args) => typeof args?.key === "string" && args.key.startsWith("github."))).toEqual([]);
    await act(async () => view.unmount()); element.remove();
  });
});
