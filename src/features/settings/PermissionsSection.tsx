import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip";
import { projectList, type Project } from "../project/api";
import {
  permissionHistoryClear,
  permissionHistoryList,
  permissionRuleAdd,
  permissionRuleDelete,
  permissionRulesList,
  permissionRuleUpdateShellOperators,
  settingsGet,
  settingsSet,
  type PermissionHistoryEntry,
  type PermissionRule,
} from "./api";

/** @adr ADR-0079.D4 @adr ADR-0093.D3 */
export function PermissionsSection() {
  const [rules, setRules] = useState<PermissionRule[]>([]);
  const [history, setHistory] = useState<PermissionHistoryEntry[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState<"project" | "user">("user");
  const [projectId, setProjectId] = useState<string>("");
  const [decision, setDecision] = useState<"allow" | "deny">("allow");
  const [ruleType, setRuleType] = useState<"command" | "mcp">("command");
  const [command, setCommand] = useState("");
  const [allowShellOperators, setAllowShellOperators] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const [nextRules, nextHistory, nextProjects, allowOperatorsSetting] = await Promise.all([
        permissionRulesList(),
        permissionHistoryList(100),
        projectList().catch(() => [] as Project[]),
        settingsGet("permissions.allow_shell_operators").catch(() => null),
      ]);
      setRules(nextRules);
      setHistory(nextHistory);
      setProjects(nextProjects);
      setAllowShellOperators(allowOperatorsSetting === true);
      setProjectId((prev) => prev || (nextProjects[0] ? String(nextProjects[0].id) : ""));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleAddRule(event: FormEvent) {
    event.preventDefault();
    const trimmed = command.trim();
    if (!trimmed) return;
    const selectedProjectId = scope === "project" ? Number(projectId) : null;
    if (scope === "project" && !selectedProjectId) {
      setError("Select a project for a project-scoped rule.");
      return;
    }
    setBusy(true);
    try {
      const created = await permissionRuleAdd(scope, selectedProjectId, decision, trimmed, ruleType);
      setRules((prev) => [created, ...prev.filter((rule) => rule.id !== created.id)]);
      setCommand("");
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRule(id: number) {
    setBusy(true);
    try {
      await permissionRuleDelete(id);
      setRules((prev) => prev.filter((rule) => rule.id !== id));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleClearHistory() {
    setBusy(true);
    try {
      await permissionHistoryClear();
      setHistory([]);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAllowShellOperators(checked: boolean) {
    const previous = allowShellOperators;
    setAllowShellOperators(checked);
    setBusy(true);
    try {
      await settingsSet("permissions.allow_shell_operators", checked);
      setError(null);
    } catch (cause) {
      setAllowShellOperators(previous);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRuleShellOperators(rule: PermissionRule, checked: boolean) {
    const previous = Boolean(rule.allow_shell_operators);
    setRules((prev) => prev.map((item) => (item.id === rule.id ? { ...item, allow_shell_operators: checked } : item)));
    setBusy(true);
    try {
      const updated = await permissionRuleUpdateShellOperators(rule.id, checked);
      setRules((prev) => prev.map((item) => (item.id === rule.id ? updated : item)));
      setError(null);
    } catch (cause) {
      setRules((prev) => prev.map((item) => (item.id === rule.id ? { ...item, allow_shell_operators: previous } : item)));
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6" aria-label="Permissions">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <div className="space-y-3">
        <div>
          <h2 className="font-medium">Permission Rules</h2>
          <p className="text-sm text-muted-foreground">
            Saved rules auto-approve or auto-deny shell commands and MCP tools. Project rules override user rules.
          </p>
        </div>

        <Card className="shadow-none">
          <CardContent className="space-y-3 pt-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <label htmlFor="allow-shell-operators" className="text-sm font-medium">
                  Allow shell operators for all rules
                </label>
                <p className="text-xs text-muted-foreground">
                  When ON, all Allow command rules match multiline, pipes (<code>|</code>), chaining (<code>&amp;&amp;</code>, <code>;</code>), redirections, or subshells. When OFF, only rules with Shell operators enabled below allow them.
                </p>
              </div>
              <Switch
                id="allow-shell-operators"
                aria-label="Allow shell operators in permission rules"
                checked={allowShellOperators}
                disabled={busy || loading}
                onCheckedChange={(checked) => void handleToggleAllowShellOperators(checked)}
              />
            </div>

            {allowShellOperators && (
              <div
                role="status"
                aria-label="Shell operators warning"
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              >
                <strong>Warning:</strong> Saved rules will auto-approve or auto-deny commands even when they contain pipes (<code>|</code>), command chaining (<code>&amp;&amp;</code>, <code>;</code>), redirections (<code>&gt;</code>, <code>&lt;</code>), subshells (<code>$(...)</code>), or multiline arguments. A rule like <code>gh pr create</code> can match chained or piped commands—enable only if you accept that risk.
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardContent className="space-y-4 pt-4">
            <form onSubmit={(event) => void handleAddRule(event)} className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Rule scope"
                value={scope}
                disabled={busy}
                onChange={(event) => setScope(event.target.value as "project" | "user")}
                className="h-8 rounded border bg-background px-2 text-sm"
              >
                <option value="user">User</option>
                <option value="project" disabled={projects.length === 0}>Project</option>
              </select>

              {scope === "project" && (
                <select
                  aria-label="Rule project"
                  value={projectId}
                  disabled={busy || projects.length === 0}
                  onChange={(event) => setProjectId(event.target.value)}
                  className="h-8 rounded border bg-background px-2 text-sm"
                >
                  {projects.map((project) => (
                    <option key={project.id} value={String(project.id)}>{project.name}</option>
                  ))}
                </select>
              )}

              <select
                aria-label="Rule decision"
                value={decision}
                disabled={busy}
                onChange={(event) => setDecision(event.target.value as "allow" | "deny")}
                className="h-8 rounded border bg-background px-2 text-sm"
              >
                <option value="allow">Allow</option>
                <option value="deny">Deny</option>
              </select>

              <select
                aria-label="Rule type"
                value={ruleType}
                disabled={busy}
                onChange={(event) => setRuleType(event.target.value as "command" | "mcp")}
                className="h-8 rounded border bg-background px-2 text-sm"
              >
                <option value="command">Command</option>
                <option value="mcp">MCP Tool</option>
              </select>

              <Input
                aria-label={ruleType === "mcp" ? "MCP tool name" : "Command prefix"}
                placeholder={ruleType === "mcp" ? "e.g. read_subagent or *" : "e.g. gh issue create"}
                value={command}
                disabled={busy}
                onChange={(event) => setCommand(event.target.value)}
                className="h-8 min-w-48 flex-1 font-mono text-sm"
              />

              <Button type="submit" size="sm" disabled={busy || !command.trim()}>
                Add rule
              </Button>
            </form>

            {loading ? (
              <p className="text-sm text-muted-foreground">Loading permission rules…</p>
            ) : rules.length === 0 ? (
              <p className="text-sm text-muted-foreground">No saved permission rules yet.</p>
            ) : (
              <TooltipProvider>
                <ul className="divide-y">
                  {rules.map((rule) => {
                    const isShellAllowRule = rule.decision === "allow" && !rule.display_command.startsWith("mcp:");
                    const ruleOperatorsEnabled = allowShellOperators || Boolean(rule.allow_shell_operators);
                    return (
                      <li key={rule.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Badge variant={rule.decision === "allow" ? "secondary" : "destructive"}>
                            {rule.decision === "allow" ? "Allow" : "Deny"}
                          </Badge>
                          <Badge variant="outline">
                            {rule.scope === "project" ? `Project: ${rule.project_name ?? `#${rule.project_id}`}` : "User"}
                          </Badge>
                          {rule.display_command.startsWith("mcp:") && <Badge variant="outline">MCP</Badge>}
                          <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                            {rule.display_command}
                          </code>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          {isShellAllowRule && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs text-muted-foreground">Shell operators</span>
                                  <Switch
                                    size="sm"
                                    aria-label={`Allow shell operators for ${rule.display_command}`}
                                    checked={ruleOperatorsEnabled}
                                    disabled={busy || allowShellOperators}
                                    onCheckedChange={(checked) => void handleToggleRuleShellOperators(rule, checked)}
                                  />
                                </div>
                              </TooltipTrigger>
                              <TooltipContent>
                                {allowShellOperators
                                  ? "Enabled globally by 'Allow shell operators for all rules'"
                                  : "Allow multiline, pipes (|), chaining (&&, ;), redirections, or subshells"}
                              </TooltipContent>
                            </Tooltip>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            aria-label={`Remove rule ${rule.display_command}`}
                            onClick={() => void handleDeleteRule(rule.id)}
                          >
                            Remove
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </TooltipProvider>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Decision History</h2>
            <p className="text-sm text-muted-foreground">Recent manual and rule-matched permission decisions.</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={busy || history.length === 0} onClick={() => void handleClearHistory()}>
            Clear history
          </Button>
        </div>

        <Card className="shadow-none">
          <CardContent className="pt-4">
            {loading ? (
              <p className="text-sm text-muted-foreground">Loading history…</p>
            ) : history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No permission decisions recorded yet.</p>
            ) : (
              <ul className="divide-y">
                {history.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1 py-2 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={entry.decision === "deny" || entry.decision === "cancelled" ? "destructive" : "secondary"}>
                          {entry.decision}
                        </Badge>
                        <Badge variant="outline">
                          {entry.source === "rule" ? `Rule (${entry.scope ?? "user"})` : entry.scope ? `Manual (${entry.scope})` : "Manual"}
                        </Badge>
                        {entry.project_name && <span className="text-xs text-muted-foreground">{entry.project_name}</span>}
                        <span className="text-xs text-muted-foreground">{entry.harness}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">{entry.created_at}</span>
                    </div>
                    <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {entry.command || entry.operation}
                    </code>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
