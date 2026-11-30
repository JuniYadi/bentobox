import { mock } from "bun:test";

// Load the Tauri exports before replacing the IPC boundary for behavioral tests.
const core = await import("@tauri-apps/api/core");
/** @adr ADR-0030.D1 */
export const ipc = { handler: async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => null };
mock.module("@tauri-apps/api/core", () => ({ ...core, invoke: (command: string, args?: Record<string, unknown>) => ipc.handler(command, args) }));
