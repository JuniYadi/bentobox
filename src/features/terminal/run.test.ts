import { describe, expect, test } from "bun:test";
import { extractFirstShellCommand, runCommandInSession, sendCommandToSession, stripAnsi } from "./run";
import { registerTerminalSendHandler, sendToSidebarTerminal } from "./runner";

describe("extractFirstShellCommand", () => {
  test("extracts first line of shell fence and ignores non-shell fences", () => {
    expect(extractFirstShellCommand("Run this:\n```bash\nbun test\necho done\n```")).toBe("bun test");
    expect(extractFirstShellCommand("```ts\nconst x = 1;\n```")).toBeNull();
  });
});

describe("stripAnsi", () => {
  test("removes CSI, OSC, and carriage returns", () => {
    const raw = "\x1b]0;zsh\x07\x1b[32mok\x1b[0m\r\nnext line\r";
    expect(stripAnsi(raw)).toBe("ok\nnext line\n");
  });
});

describe("runCommandInSession", () => {
  test("wraps command with sentinels, strips ANSI, and captures output + exitCode", async () => {
    const listeners = new Set<(data: string) => void>();
    const exitListeners = new Set<() => void>();
    const writes: string[] = [];

    const session = {
      id: "term:1",
      ready: Promise.resolve(),
      listeners,
      exitListeners,
    };

    const promise = runCommandInSession(session, "echo hi && false", {
      cwd: "/tmp/my'dir",
      write: async (_id, data) => {
        writes.push(data);
        const tokenMatch = /__BENTOBOX_START_%s__\\n' '([^']+)'/.exec(data);
        const token = tokenMatch?.[1];
        expect(token).toBeTruthy();
        // Simulate echoed command line + colored output + exit code
        for (const listener of listeners) {
          listener(`printf '\\n__BENTOBOX_START_%s__\\n' '${token}'\r\n`);
          listener(`\r\n__BENTOBOX_START_${token}__\r\n`);
          listener(`\x1b[36mhi\x1b[0m\r\n`);
          listener(`\r\n__BENTOBOX_END_${token}__:1\r\n$ `);
        }
      },
    });

    const result = await promise;
    expect(writes[0]).toContain("cd -- '/tmp/my'\\''dir' && {");
    expect(result).toEqual({ output: "hi", exitCode: 1 });
    expect(listeners.size).toBe(0);
    expect(exitListeners.size).toBe(0);
  });

  test("rejects if terminal closes before command finishes", async () => {
    const listeners = new Set<(data: string) => void>();
    const exitListeners = new Set<() => void>();
    const session = {
      id: "term:2",
      ready: Promise.resolve(),
      listeners,
      exitListeners,
    };

    const promise = runCommandInSession(session, "sleep 10", {
      write: async () => {
        for (const listener of exitListeners) listener();
      },
    });

    await expect(promise).rejects.toThrow("Terminal closed before command finished");
  });
});

describe("sendCommandToSession", () => {
  test("[ADR-0094.D1] writes command without sentinels or waiting for exit", async () => {
    const writes: string[] = [];
    const session = { id: "term:3", ready: Promise.resolve() };

    await sendCommandToSession(session, "ssh-keygen -t ed25519", {
      cwd: "/tmp/repo",
      write: async (_id, data) => {
        writes.push(data);
      },
    });

    expect(writes).toEqual(["cd -- '/tmp/repo' && {\nssh-keygen -t ed25519\n}\n"]);
    expect(writes[0]).not.toContain("__BENTOBOX_START_");
  });

  test("[ADR-0094.D1] sendToSidebarTerminal delegates to registered handler", async () => {
    const calls: Array<{ command: string; cwd?: string }> = [];
    const unregister = registerTerminalSendHandler(async (command, cwd) => {
      calls.push({ command, cwd });
    });
    try {
      await sendToSidebarTerminal("bun dev", "/repo");
      expect(calls).toEqual([{ command: "bun dev", cwd: "/repo" }]);
    } finally {
      unregister();
    }
    await expect(sendToSidebarTerminal("bun dev", "/repo")).rejects.toThrow("Terminal panel is unavailable");
  });
});
