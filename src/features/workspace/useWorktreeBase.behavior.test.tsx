import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let preview: { reference: string; commit: string; fetched: boolean; dirtyFiles: number; warning: string | null } | Error;
const toasts: Array<{ kind: string; message: string }> = [];

mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string) => command === "worktree_source_preview" ? (preview instanceof Error ? Promise.reject(preview) : Promise.resolve(preview)) : Promise.resolve(null),
}));
mock.module("sonner", () => ({
  toast: Object.assign((message: string) => toasts.push({ kind: "plain", message }), {
    success: (message: string) => toasts.push({ kind: "success", message }),
    warning: (message: string) => toasts.push({ kind: "warning", message }),
    error: (message: string) => toasts.push({ kind: "error", message }),
  }),
}));

let root: Root; let container: HTMLElement;
let confirmBase: (projectId: number) => Promise<boolean>;

beforeAll(async () => {
  const { createRoot } = await import("react-dom/client");
  const { useWorktreeBase } = await import("./useWorktreeBase");
  function Harness() { const gate = useWorktreeBase(); confirmBase = gate.confirmBase; return <>{gate.dialog}</>; }
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<Harness />); });
});
afterEach(() => { toasts.length = 0; });
afterAll(async () => { await act(async () => root.unmount()); await GlobalRegistrator.unregister(); });

const clean = { reference: "origin/main", commit: "abcdef1234567", fetched: true, dirtyFiles: 0, warning: null };

test("[ADR-0065.D2] a clean checkout proceeds and a toast names the base", async () => {
  preview = clean;
  let proceed = false;
  await act(async () => { proceed = await confirmBase(1); });
  expect(proceed).toBe(true);
  expect(toasts).toEqual([{ kind: "success", message: "Worktree from origin/main @ abcdef1." }]);
});

test("[ADR-0065.D2] a dirty checkout asks first; Continue proceeds and the toast says how many files were left out", async () => {
  preview = { ...clean, dirtyFiles: 3 };
  let result: Promise<boolean> | undefined;
  await act(async () => { result = confirmBase(1); });
  expect(document.body.textContent).toContain("3 uncommitted files");
  expect(toasts).toEqual([]);
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent === "Continue")!;
  await act(async () => { button.click(); });
  expect(await result).toBe(true);
  expect(toasts[0]).toEqual({ kind: "warning", message: "Worktree from origin/main @ abcdef1. 3 uncommitted files not included." });
});

test("[ADR-0065.D2] Cancel stops the send and shows no toast", async () => {
  preview = { ...clean, dirtyFiles: 1 };
  let result: Promise<boolean> | undefined;
  await act(async () => { result = confirmBase(1); });
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent === "Cancel")!;
  await act(async () => { button.click(); });
  expect(await result).toBe(false);
  expect(toasts).toEqual([]);
});

test("[ADR-0065.D2] a failed preview never blocks the send", async () => {
  preview = new Error("boom");
  let proceed = false;
  await act(async () => { proceed = await confirmBase(1); });
  expect(proceed).toBe(true);
  expect(toasts[0].kind).toBe("error");
});
