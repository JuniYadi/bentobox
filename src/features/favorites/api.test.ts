import { expect, mock, test } from "bun:test";

const invoked: { command: string; args: unknown }[] = [];
// Mocks are process-wide in bun: keep the real exports so other test files can still load the module.
const tauriCore = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({ ...tauriCore, invoke: (command: string, args?: unknown) => { invoked.push({ command, args }); return Promise.resolve(); } }));
// Exception: the wrapper must bind the mocked Tauri module before it is imported.
const { favoritesList, favoriteAdd, favoriteRemove } = await import("./api");

test("[ADR-0024.D2] favorites wrappers use the specified commands and arguments", async () => {
  await favoritesList();
  await favoriteAdd("codex", "model", "xhigh", "Model");
  await favoriteRemove(7);
  expect(invoked).toEqual([
    { command: "favorites_list", args: undefined },
    { command: "favorite_add", args: { harness: "codex", model: "model", effort: "xhigh", name: "Model" } },
    { command: "favorite_remove", args: { id: 7 } },
  ]);
});
