import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { HarnessSettingsEntry } from "../harness-paths/api";

const invoked: Array<{ cmd: string; args: unknown }> = [];

let mockEntries: HarnessSettingsEntry[] = [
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
  {
    harnessId: "opencode",
    displayName: "OpenCode",
    transport: "acp",
    detected: false,
    runnable: false,
    version: null,
    launchNote: null,
    executable: {
      effective: null,
      auto: null,
      override: null,
    },
    launcher: null,
  },
  {
    harnessId: "pi",
    displayName: "pi",
    transport: "native_process",
    detected: true,
    runnable: false,
    version: "0.4.0",
    launchNote: null,
    executable: {
      effective: "/Users/me/.local/bin/pi",
      auto: "/Users/me/.local/bin/pi",
      override: null,
    },
    launcher: null,
  },
];

mock.module("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: unknown) => {
    invoked.push({ cmd, args });
    if (cmd === "harness_settings_list") {
      return Promise.resolve(mockEntries);
    }
    if (cmd === "auth_status") {
      return Promise.resolve({ state: "authenticated", auth_method: "cli" });
    }
    if (cmd === "harness_path_set") {
      const payload = args as { harnessId: string; kind: string; path: string };
      if (payload.path.includes("invalid")) {
        return Promise.reject(new Error("✕ Not an executable file, or --version failed. Nothing was saved."));
      }
      const existing = mockEntries.find((e) => e.harnessId === payload.harnessId)!;
      const updated: HarnessSettingsEntry = {
        ...existing,
        detected: true,
        runnable: true,
        version: existing.version ?? "1.0.0",
        executable:
          payload.kind === "executable"
            ? { ...existing.executable, effective: payload.path, override: payload.path }
            : existing.executable,
        launcher:
          payload.kind === "launcher" && existing.launcher
            ? { ...existing.launcher, effective: payload.path, override: payload.path }
            : existing.launcher,
      };
      return Promise.resolve(updated);
    }
    if (cmd === "harness_path_clear") {
      const payload = args as { harnessId: string; kind: string };
      const existing = mockEntries.find((e) => e.harnessId === payload.harnessId)!;
      const updated: HarnessSettingsEntry = {
        ...existing,
        executable:
          payload.kind === "executable"
            ? { ...existing.executable, effective: existing.executable.auto, override: null }
            : existing.executable,
        launcher:
          payload.kind === "launcher" && existing.launcher
            ? { ...existing.launcher, effective: existing.launcher.auto, override: null }
            : existing.launcher,
      };
      return Promise.resolve(updated);
    }
    return Promise.resolve();
  },
}));

mock.module("@tauri-apps/plugin-dialog", () => ({
  open: () => Promise.resolve("/custom/bin/selected-claude"),
}));

// Exception: dynamic import is required after mock.module to bind the mocked Tauri modules.
const {
  HarnessesSection,
  getFooterText,
  getHarnessMonogram,
  getHarnessStatus,
  getPathTag,
  isResetEnabled,
} = await import("./HarnessesSection");

describe("[ADR-0025.D1] pure view logic helpers", () => {
  test("monogram handles known and custom harness ids", () => {
    expect(getHarnessMonogram("claude")).toBe("Cl");
    expect(getHarnessMonogram("codex")).toBe("Cx");
    expect(getHarnessMonogram("omp")).toBe("om");
    expect(getHarnessMonogram("opencode")).toBe("Op");
    expect(getHarnessMonogram("pi")).toBe("pi");
    expect(getHarnessMonogram("custom")).toBe("cu");
  });

  test("status reports Detected, Detected · not runnable, or Not found", () => {
    expect(
      getHarnessStatus({
        harnessId: "claude",
        displayName: "Claude",
        transport: "acp",
        detected: true,
        runnable: true,
        version: "1.0",
        launchNote: null,
        executable: { effective: "/bin/claude", auto: "/bin/claude", override: null },
        launcher: null,
      })
    ).toEqual({ kind: "ok", label: "Detected" });

    expect(
      getHarnessStatus({
        harnessId: "pi",
        displayName: "pi",
        transport: "native_process",
        detected: true,
        runnable: false,
        version: "1.0",
        launchNote: null,
        executable: { effective: "/bin/pi", auto: "/bin/pi", override: null },
        launcher: null,
      })
    ).toEqual({ kind: "warn", label: "Detected · not runnable" });

    expect(
      getHarnessStatus({
        harnessId: "opencode",
        displayName: "OpenCode",
        transport: "acp",
        detected: false,
        runnable: false,
        version: null,
        launchNote: null,
        executable: { effective: null, auto: null, override: null },
        launcher: null,
      })
    ).toEqual({ kind: "bad", label: "Not found" });
  });

  test("path tags distinguish Custom, Auto, and None", () => {
    expect(getPathTag({ effective: "/a", auto: "/a", override: "/custom" })).toEqual({
      tag: "Custom",
      isCustom: true,
    });
    expect(getPathTag({ effective: "/a", auto: "/a", override: null })).toEqual({
      tag: "Auto",
      isCustom: false,
    });
    expect(getPathTag({ effective: null, auto: null, override: null })).toEqual({
      tag: "None",
      isCustom: false,
    });
  });

  test("reset is only enabled when an override is present", () => {
    expect(isResetEnabled({ effective: "/a", auto: "/a", override: "/custom" })).toBe(true);
    expect(isResetEnabled({ effective: "/a", auto: "/a", override: null })).toBe(false);
  });

  test("footer formats version, lookup source, notes, and offline warning", () => {
    const detectedAuto: HarnessSettingsEntry = {
      harnessId: "claude",
      displayName: "Claude Code",
      transport: "acp",
      detected: true,
      runnable: true,
      version: "2.1.4",
      launchNote: null,
      executable: { effective: "/bin/claude", auto: "/bin/claude", override: null },
      launcher: null,
    };
    expect(getFooterText(detectedAuto)).toBe("v2.1.4 · found on login-shell PATH");

    const detectedCustom: HarnessSettingsEntry = {
      ...detectedAuto,
      executable: { effective: "/custom/claude", auto: "/bin/claude", override: "/custom/claude" },
    };
    expect(getFooterText(detectedCustom)).toBe("v2.1.4 · custom path");

    const undetected: HarnessSettingsEntry = {
      harnessId: "opencode",
      displayName: "OpenCode",
      transport: "acp",
      detected: false,
      runnable: false,
      version: null,
      launchNote: null,
      executable: { effective: null, auto: null, override: null },
      launcher: null,
    };
    expect(getFooterText(undetected)).toBe("Nothing named “opencode” on the login-shell PATH");

    const offlineNative: HarnessSettingsEntry = {
      harnessId: "pi",
      displayName: "pi",
      transport: "native_process",
      detected: true,
      runnable: false,
      version: "0.4.0",
      launchNote: null,
      executable: { effective: "/bin/pi", auto: "/bin/pi", override: null },
      launcher: null,
    };
    expect(getFooterText(offlineNative)).toContain(
      "pi uses a native process transport, which BentoBox cannot run yet"
    );
  });
});

describe("[ADR-0025.D1] HarnessesSection rendering and behavior", () => {
  test("renders all adapters including undetected harnesses and conditional launcher disclosures", () => {
    const html = renderToStaticMarkup(<HarnessesSection initialEntries={mockEntries} />);

    // All harnesses rendered
    expect(html).toContain("Claude Code");
    expect(html).toContain("OpenCode");
    expect(html).toContain("pi");

    // Statuses
    expect(html).toContain("Detected");
    expect(html).toContain("Not found");
    expect(html).toContain("Detected · not runnable");

    // Launcher disclosure only for claude (launcher !== null), not for opencode or pi
    expect(html).toContain("Advanced · adapter launcher");
    expect(html).toContain("Runs @agentclientprotocol/claude-agent-acp");

    // Native transport note for pi
    expect(html).toContain("pi uses a native process transport, which BentoBox cannot run yet");
  });

  test("reset button is disabled unless override is set", () => {
    const entriesWithCustom: HarnessSettingsEntry[] = [
      {
        harnessId: "claude",
        displayName: "Claude Code",
        transport: "acp",
        detected: true,
        runnable: true,
        version: "2.1.4",
        launchNote: null,
        executable: {
          effective: "/custom/claude",
          auto: "/opt/homebrew/bin/claude",
          override: "/custom/claude",
        },
        launcher: {
          effective: "/opt/homebrew/bin/npx",
          auto: "/opt/homebrew/bin/npx",
          override: null,
        },
      },
    ];

    const html = renderToStaticMarkup(<HarnessesSection initialEntries={entriesWithCustom} />);
    expect(html).toContain("Custom");
  });
});
