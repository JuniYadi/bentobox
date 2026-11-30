import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { SettingsView as SettingsViewType } from "./SettingsView";
import type { createRoot as CreateRoot, Root } from "react-dom/client";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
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
});
