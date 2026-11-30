import { expect, mock, test } from "bun:test";

const calls: Array<{ command: string; args: unknown }> = [];
mock.module("@tauri-apps/api/core", () => ({ invoke: async (command: string, args: unknown) => { calls.push({ command, args }); } }));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
// The session API must bind the mocked Tauri invoke implementation.
const { sessionSetConcise, setSessionWorktree } = await import("./api");

test("[ADR-0032.D4] concise and worktree selections invoke their persistent session commands", async () => {
  await sessionSetConcise(42, true);
  await setSessionWorktree(42, false);
  expect(calls).toEqual([
    { command: "session_set_concise", args: { sessionId: 42, enabled: true } },
    { command: "session_set_worktree", args: { id: 42, enabled: false } },
  ]);
});
