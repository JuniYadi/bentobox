import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { PermissionHistoryEntry, PermissionRule } from "./api";
import type { PermissionsSection as SectionType } from "./PermissionsSection";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ PermissionsSection: Section } = await import("./PermissionsSection"));
});
afterEach(() => {
  ipc.handler = async () => null;
});
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0079.D4] PermissionsSection loads rules and history, adds/removes rules, and clears history", async () => {
  let rules: PermissionRule[] = [
    {
      id: 1,
      scope: "project",
      project_id: 10,
      project_name: "bentobox",
      decision: "allow",
      command_prefix: ["gh", "issue", "create"],
      display_command: "gh issue create",
      created_at: "2026-12-09T00:00:00Z",
    },
  ];
  let history: PermissionHistoryEntry[] = [
    {
      id: 1,
      session_id: 1,
      project_id: 10,
      project_name: "bentobox",
      task_id: "t1",
      harness: "codex",
      command: "gh issue create --title test",
      operation: "Run gh",
      decision: "allow",
      source: "rule",
      scope: "project",
      rule_id: 1,
      created_at: "2026-12-09T00:00:00Z",
    },
  ];
  const calls: Array<{ command: string; args: unknown }> = [];

  ipc.handler = async (command, args) => {
    calls.push({ command, args });
    switch (command) {
      case "permission_rules_list":
        return rules;
      case "permission_history_list":
        return history;
      case "project_list":
        return [{ id: 10, name: "bentobox", root_path: "/tmp/bentobox", created_at: "2026-12-09" }];
      case "permission_rule_add": {
        const isMcp = args?.ruleType === "mcp" || String(args?.command ?? "").startsWith("mcp:");
        const created: PermissionRule = {
          id: rules.length + 1,
          scope: args?.scope === "project" ? "project" : "user",
          project_id: typeof args?.projectId === "number" ? args.projectId : null,
          project_name: null,
          decision: args?.decision === "deny" ? "deny" : "allow",
          command_prefix: isMcp ? ["mcp", String(args?.command ?? "read_subagent")] : ["git", "status"],
          display_command: isMcp ? `mcp:${String(args?.command ?? "read_subagent")}` : "git status",
          created_at: "2026-12-09T00:01:00Z",
        };
        rules = [created, ...rules];
        return created;
      }
      case "permission_rule_delete":
        rules = rules.filter((r) => r.id !== Number(args?.id));
        return null;
      case "permission_history_clear":
        history = [];
        return null;
      default:
        return null;
    }
  };

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<Section />);
  });
  await act(async () => {
    await Promise.resolve();
  });

  expect(container.textContent).toContain("gh issue create");
  expect(container.textContent).toContain("gh issue create --title test");

  const input = container.querySelector('input[aria-label="Command prefix"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "git status");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(container.textContent).toContain("git status");

  const ruleTypeSelect = container.querySelector('select[aria-label="Rule type"]') as HTMLSelectElement;
  await act(async () => {
    ruleTypeSelect.value = "mcp";
    ruleTypeSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const mcpInput = container.querySelector('input[aria-label="MCP tool name"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(mcpInput, "read_subagent");
    mcpInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(container.textContent).toContain("mcp:read_subagent");
  expect(container.textContent).toContain("MCP");

  const removeBtn = container.querySelector('button[aria-label="Remove rule gh issue create"]') as HTMLButtonElement;
  await act(async () => {
    removeBtn.click();
  });
  expect(calls.some((c) => c.command === "permission_rule_delete")).toBe(true);

  const clearBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Clear history")) as HTMLButtonElement;
  await act(async () => {
    clearBtn.click();
  });
  expect(calls.some((c) => c.command === "permission_history_clear")).toBe(true);
  expect(container.textContent).toContain("No permission decisions recorded yet.");

  act(() => root.unmount());
  container.remove();
});

test("PermissionsSection toggles shell operator matching and shows warning when enabled", async () => {
  let allowOperators = false;
  const calls: Array<{ command: string; args: unknown }> = [];

  ipc.handler = async (command, args) => {
    calls.push({ command, args });
    switch (command) {
      case "permission_rules_list":
        return [];
      case "permission_history_list":
        return [];
      case "project_list":
        return [];
      case "settings_get":
        return args?.key === "permissions.allow_shell_operators" ? allowOperators : null;
      case "settings_set":
        if (args?.key === "permissions.allow_shell_operators") {
          allowOperators = Boolean(args?.value);
        }
        return null;
      default:
        return null;
    }
  };

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<Section />);
  });
  await act(async () => {
    await Promise.resolve();
  });

  expect(container.querySelector('[aria-label="Shell operators warning"]')).toBeNull();

  const toggle = container.querySelector('[aria-label="Allow shell operators in permission rules"]') as HTMLButtonElement;
  await act(async () => {
    toggle.click();
  });

  expect(calls.some((c) => c.command === "settings_set" && (c.args as Record<string, unknown>)?.key === "permissions.allow_shell_operators" && (c.args as Record<string, unknown>)?.value === true)).toBe(true);
  const warning = container.querySelector('[aria-label="Shell operators warning"]');
  expect(warning).not.toBeNull();
  expect(warning?.textContent).toContain("Warning:");

  act(() => root.unmount());
  container.remove();
});

test("[ADR-0093.D3] PermissionsSection toggles per-rule shell operators for Allow command rules and reflects global override", async () => {
  let rules = [
    {
      id: 10,
      scope: "user",
      project_id: null,
      project_name: null,
      decision: "allow",
      command_prefix: ["gh", "pr", "create"],
      display_command: "gh pr create",
      allow_shell_operators: false,
      created_at: "2026-12-16T00:00:00Z",
    },
    {
      id: 11,
      scope: "user",
      project_id: null,
      project_name: null,
      decision: "allow",
      command_prefix: ["mcp", "read_subagent"],
      display_command: "mcp:read_subagent",
      allow_shell_operators: false,
      created_at: "2026-12-16T00:00:00Z",
    },
    {
      id: 12,
      scope: "user",
      project_id: null,
      project_name: null,
      decision: "deny",
      command_prefix: ["rm"],
      display_command: "rm",
      allow_shell_operators: false,
      created_at: "2026-12-16T00:00:00Z",
    },
  ];
  let allowAll = false;
  const calls: Array<{ command: string; args: unknown }> = [];

  ipc.handler = async (command, args) => {
    calls.push({ command, args });
    switch (command) {
      case "permission_rules_list":
        return rules;
      case "permission_history_list":
        return [];
      case "project_list":
        return [];
      case "settings_get":
        return args?.key === "permissions.allow_shell_operators" ? allowAll : null;
      case "settings_set":
        if (args?.key === "permissions.allow_shell_operators") {
          allowAll = Boolean(args?.value);
        }
        return null;
      case "permission_rule_update_shell_operators":
        rules = rules.map((r) => (r.id === args?.id ? { ...r, allow_shell_operators: Boolean(args?.allowShellOperators) } : r));
        return rules.find((r) => r.id === args?.id) ?? null;
      default:
        return null;
    }
  };

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<Section />);
  });
  await act(async () => {
    await Promise.resolve();
  });

  const ghToggle = container.querySelector('[aria-label="Allow shell operators for gh pr create"]') as HTMLButtonElement | null;
  expect(ghToggle).not.toBeNull();
  expect(container.querySelector('[aria-label="Allow shell operators for mcp:read_subagent"]')).toBeNull();
  expect(container.querySelector('[aria-label="Allow shell operators for rm"]')).toBeNull();

  await act(async () => {
    ghToggle?.click();
  });

  expect(
    calls.some(
      (c) =>
        c.command === "permission_rule_update_shell_operators" &&
        (c.args as Record<string, unknown>)?.id === 10 &&
        (c.args as Record<string, unknown>)?.allowShellOperators === true
    )
  ).toBe(true);

  const globalToggle = container.querySelector('[aria-label="Allow shell operators in permission rules"]') as HTMLButtonElement;
  await act(async () => {
    globalToggle.click();
  });

  const ghToggleAfterGlobal = container.querySelector('[aria-label="Allow shell operators for gh pr create"]') as HTMLButtonElement;
  expect(ghToggleAfterGlobal.disabled).toBe(true);

  act(() => root.unmount());
  container.remove();
});
