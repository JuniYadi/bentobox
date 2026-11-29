import { describe, expect, mock, test } from "bun:test";
import type { HarnessPathKind, HarnessSettingsEntry } from "./api";

const invoked: Array<{ cmd: string; args: unknown }> = [];

mock.module("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => {
    invoked.push({ cmd, args });
    if (cmd === "harness_settings_list") {
      const entries: HarnessSettingsEntry[] = [
        {
          harnessId: "claude",
          displayName: "Claude Code",
          transport: "acp",
          detected: true,
          runnable: true,
          version: "2.1.4",
          launchNote: null,
          executable: {
            effective: "/opt/homebrew/bin/claude",
            auto: "/opt/homebrew/bin/claude",
            override: null,
          },
          launcher: {
            effective: "/opt/homebrew/bin/npx",
            auto: "/opt/homebrew/bin/npx",
            override: null,
          },
        },
      ];
      return Promise.resolve(entries);
    }
    if (cmd === "harness_path_set" || cmd === "harness_path_clear") {
      const payload = args as { harnessId: string; kind: HarnessPathKind; path?: string };
      const updated: HarnessSettingsEntry = {
        harnessId: payload.harnessId,
        displayName: "Claude Code",
        transport: "acp",
        detected: true,
        runnable: true,
        version: "2.1.4",
        launchNote: null,
        executable: {
          effective: payload.kind === "executable" ? payload.path ?? "/opt/homebrew/bin/claude" : "/opt/homebrew/bin/claude",
          auto: "/opt/homebrew/bin/claude",
          override: payload.kind === "executable" ? payload.path ?? null : null,
        },
        launcher: {
          effective: payload.kind === "launcher" ? payload.path ?? "/opt/homebrew/bin/npx" : "/opt/homebrew/bin/npx",
          auto: "/opt/homebrew/bin/npx",
          override: payload.kind === "launcher" ? payload.path ?? null : null,
        },
      };
      return Promise.resolve(updated);
    }
    return Promise.resolve();
  },
}));

// Exception: dynamic import is required after mock.module to bind the mocked Tauri core module.
const { harnessSettingsList, harnessPathSet, harnessPathClear } = await import("./api");

describe("[ADR-0025.D1] harness-paths api wrappers", () => {
  test("harnessSettingsList invokes harness_settings_list without args", async () => {
    const before = invoked.length;
    const entries = await harnessSettingsList();
    expect(invoked.slice(before)).toEqual([{ cmd: "harness_settings_list", args: undefined }]);
    expect(entries).toHaveLength(1);
    expect(entries[0].harnessId).toBe("claude");
  });

  test("harnessPathSet sends camelCase harnessId, kind and path", async () => {
    const before = invoked.length;
    const entry = await harnessPathSet("claude", "executable", "/custom/bin/claude");
    expect(invoked.slice(before)).toEqual([
      {
        cmd: "harness_path_set",
        args: { harnessId: "claude", kind: "executable", path: "/custom/bin/claude" },
      },
    ]);
    expect(entry.executable.override).toBe("/custom/bin/claude");
  });

  test("harnessPathClear sends camelCase harnessId and kind", async () => {
    const before = invoked.length;
    const entry = await harnessPathClear("claude", "launcher");
    expect(invoked.slice(before)).toEqual([
      {
        cmd: "harness_path_clear",
        args: { harnessId: "claude", kind: "launcher" },
      },
    ]);
    expect(entry.launcher?.override).toBeNull();
  });
});
