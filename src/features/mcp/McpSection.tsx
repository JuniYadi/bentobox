import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import {
  mcpApproveServer,
  mcpInspectServer,
  mcpInstallServer,
  mcpListCatalog,
  mcpListInstalled,
  mcpSetScope,
  mcpSetToolEnabled,
  mcpSyncRegistry,
  mcpUninstallServer,
  type CatalogSnapshot,
  type InstallServerInput,
  type McpServerRecord,
  type RecommendedServer,
  type RegistryEntry,
} from "./api";

/** @adr ADR-0085.D1 */
/** @adr ADR-0085.D3 */
/** @adr ADR-0085.D6 */

const PAGE_SIZE = 25;

export interface McpSectionProps {
  loadCatalog?: (query?: string, limit?: number, offset?: number) => Promise<CatalogSnapshot>;
  loadInstalled?: () => Promise<McpServerRecord[]>;
  syncRegistry?: () => Promise<unknown>;
  installServer?: (input: InstallServerInput) => Promise<McpServerRecord>;
  approveServer?: (serverId: string) => Promise<McpServerRecord>;
  inspectServer?: (serverId: string) => Promise<McpServerRecord>;
  setToolEnabled?: (serverId: string, toolName: string, enabled: boolean) => Promise<McpServerRecord>;
  setScope?: (serverId: string, scopeType: "user" | "project" | "team", scopeId: string, enabled: boolean) => Promise<McpServerRecord>;
  uninstallServer?: (serverId: string) => Promise<void>;
}

const TIER_LABELS: Record<string, string> = {
  recommended: "Recommended",
  registry_verified: "Registry, verified",
  custom: "Custom",
};

/** @adr ADR-0085.D1 */
/** @adr ADR-0085.D3 */
/** @adr ADR-0085.D6 */
export function McpSection({
  loadCatalog = mcpListCatalog,
  loadInstalled = mcpListInstalled,
  syncRegistry = mcpSyncRegistry,
  installServer = mcpInstallServer,
  approveServer = mcpApproveServer,
  inspectServer = mcpInspectServer,
  setToolEnabled = mcpSetToolEnabled,
  setScope = mcpSetScope,
  uninstallServer = mcpUninstallServer,
}: McpSectionProps) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [installed, setInstalled] = useState<McpServerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingInstall, setPendingInstall] = useState<InstallServerInput | null>(null);
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customTransport, setCustomTransport] = useState<"stdio" | "http" | "sse">("stdio");
  const [customCommand, setCustomCommand] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customVersion, setCustomVersion] = useState("");

  const refresh = useCallback(async (search: string, pageIndex: number) => {
    setLoading(true);
    try {
      const [cat, inst] = await Promise.all([
        loadCatalog(search, PAGE_SIZE, pageIndex * PAGE_SIZE),
        loadInstalled(),
      ]);
      setCatalog(cat);
      setInstalled(inst);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }, [loadCatalog, loadInstalled]);

  useEffect(() => {
    void refresh(query, page);
  }, [refresh, query, page]);

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      await syncRegistry();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSyncing(false);
      await refresh(query, page);
    }
  };

  const openInstallDialog = (entry: RecommendedServer | RegistryEntry, tier: "recommended" | "registry_verified") => {
    const isRec = tier === "recommended";
    const initialSecrets: Record<string, string> = {};
    for (const key of entry.declared_env) initialSecrets[key] = "";
    setSecretInputs(initialSecrets);
    setPendingInstall({
      id: entry.id,
      name: entry.name,
      tier,
      transport: entry.transport as "stdio" | "http" | "sse",
      command: entry.command,
      args: entry.args,
      url: isRec ? "" : (entry as RegistryEntry).url,
      version: entry.version,
      integrity: entry.integrity,
      declared_env: entry.declared_env,
      user_env: {},
      secret_env: {},
      headers: {},
      secret_headers: {},
      approve_now: true,
    });
  };

  const handleConfirmInstall = async () => {
    if (!pendingInstall) return;
    setError(null);
    try {
      const secretEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(secretInputs)) {
        if (v.trim()) secretEnv[k] = v;
      }
      await installServer({ ...pendingInstall, secret_env: secretEnv });
      setPendingInstall(null);
      setSecretInputs({});
      await refresh(query, page);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handleAddCustom = async () => {
    setError(null);
    const args = customArgs.trim() ? customArgs.trim().split(/\s+/) : [];
    setPendingInstall({
      name: customName.trim(),
      tier: "custom",
      transport: customTransport,
      command: customTransport === "stdio" ? customCommand.trim() : "",
      args: customTransport === "stdio" ? args : [],
      url: customTransport === "stdio" ? "" : customUrl.trim(),
      version: customVersion.trim(),
      integrity: "",
      declared_env: [],
      user_env: {},
      secret_env: {},
      headers: {},
      secret_headers: {},
      approve_now: true,
    });
    setShowCustomForm(false);
  };

  const isUserEnabled = (server: McpServerRecord) =>
    server.scopes.some((s) => s.scope_type === "user" && s.enabled);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder="Search MCP catalog..."
            className="h-8 rounded-md border border-border bg-background px-2.5 text-sm text-foreground placeholder:text-muted-foreground"
          />
          <Button size="sm" variant="outline" onClick={() => void handleSync()} disabled={syncing}>
            {syncing ? "Syncing..." : "Refresh registry"}
          </Button>
        </div>
        <Button size="sm" variant="outline" onClick={() => setShowCustomForm((v) => !v)}>
          Add custom server
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Source: Bundled Recommended + Official MCP Registry ({catalog?.source_url ?? "https://registry.modelcontextprotocol.io"})
        </span>
        {catalog?.meta.last_synced_at && (
          <span>
            Last synced: {catalog.meta.last_synced_at} ({catalog.meta.total_count} cached)
          </span>
        )}
      </div>
      {catalog?.meta.last_error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          Registry sync failed (showing cached catalog): {catalog.meta.last_error}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </div>
      )}

      {showCustomForm && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <p className="text-xs font-medium text-foreground">Add custom MCP server</p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Server name"
                className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
              />
              <select
                value={customTransport}
                onChange={(e) => setCustomTransport(e.target.value as "stdio" | "http" | "sse")}
                aria-label="Transport"
                className="h-8 rounded-md border border-border bg-background px-2 text-sm"
              >
                <option value="stdio">stdio</option>
                <option value="http">http (https://)</option>
                <option value="sse">sse (https://)</option>
              </select>
            </div>
            {customTransport === "stdio" ? (
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={customCommand}
                  onChange={(e) => setCustomCommand(e.target.value)}
                  placeholder="Command (e.g. npx)"
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
                />
                <input
                  type="text"
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                  placeholder="Args (space separated)"
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
                />
                <input
                  type="text"
                  value={customVersion}
                  onChange={(e) => setCustomVersion(e.target.value)}
                  placeholder="Pinned version (optional)"
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
                />
              </div>
            ) : (
              <input
                type="url"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm"
              />
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowCustomForm(false)}>Cancel</Button>
              <Button size="sm" onClick={() => void handleAddCustom()}>Review & Install</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {pendingInstall && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-foreground">Install {pendingInstall.name}</p>
              <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {TIER_LABELS[pendingInstall.tier] ?? pendingInstall.tier}
              </span>
            </div>
            {pendingInstall.tier === "custom" && (
              <p className="text-xs text-destructive">
                Warning: Custom servers run local commands or connect to remote endpoints with your approval. Review the exact command carefully.
              </p>
            )}
            <div className="rounded bg-muted/50 p-2 font-mono text-xs text-foreground">
              {pendingInstall.transport === "stdio"
                ? `${pendingInstall.command} ${pendingInstall.args.join(" ")}`
                : pendingInstall.url}
            </div>
            {pendingInstall.version && (
              <p className="text-xs text-muted-foreground">
                Version: {pendingInstall.version} {pendingInstall.integrity ? `(${pendingInstall.integrity})` : ""}
              </p>
            )}
            {pendingInstall.declared_env.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-foreground">Secrets (stored in OS keychain)</p>
                {pendingInstall.declared_env.map((envKey) => (
                  <div key={envKey} className="flex items-center gap-2">
                    <label className="w-48 font-mono text-xs text-muted-foreground">{envKey}</label>
                    <input
                      type="password"
                      value={secretInputs[envKey] ?? ""}
                      onChange={(e) => setSecretInputs((prev) => ({ ...prev, [envKey]: e.target.value }))}
                      placeholder="Secret value (optional)"
                      className="h-7 flex-1 rounded border border-border bg-background px-2 text-xs"
                    />
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPendingInstall(null)}>Cancel</Button>
              <Button size="sm" onClick={() => void handleConfirmInstall()}>
                {pendingInstall.tier === "recommended" ? "Install" : "Approve & Install"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {installed.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Installed</h3>
          {installed.map((server) => (
            <Card key={server.id}>
              <CardContent className="space-y-2 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{server.name}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        {TIER_LABELS[server.tier] ?? server.tier}
                      </span>
                      <span className="text-xs text-muted-foreground">{server.transport}</span>
                      {server.domain && <span className="text-xs text-muted-foreground">{server.domain}</span>}
                    </div>
                    <p className="font-mono text-xs text-muted-foreground">
                      {server.transport === "stdio" ? `${server.command} ${server.args.join(" ")}` : server.url}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={isUserEnabled(server) ? "default" : "outline"}
                      onClick={() => void setScope(server.id, "user", "", !isUserEnabled(server)).then(() => refresh(query, page))}
                    >
                      {isUserEnabled(server) ? "User: On" : "User: Off"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void inspectServer(server.id).then(() => refresh(query, page)).catch((e) => setError(String(e)))}
                    >
                      Inspect tools
                    </Button>
                    {server.needs_reapproval && (
                      <Button
                        size="sm"
                        onClick={() => void approveServer(server.id).then(() => refresh(query, page)).catch((e) => setError(String(e)))}
                      >
                        Approve
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void uninstallServer(server.id).then(() => refresh(query, page))}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                {server.is_deprecated && (
                  <p className="text-xs text-destructive">Deprecated or deleted in the registry.</p>
                )}
                {server.needs_reapproval && (
                  <p className="text-xs text-destructive">Approval required before attaching to sessions.</p>
                )}
                {server.tools.length > 0 && (
                  <div className="space-y-1 border-t border-border pt-2">
                    <p className="text-xs font-medium text-muted-foreground">Tools ({server.tools.length})</p>
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {server.tools.map((tool) => (
                        <label key={tool.name} className="flex items-start gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={tool.enabled}
                            onChange={(e) =>
                              void setToolEnabled(server.id, tool.name, e.target.checked).then(() => refresh(query, page))
                            }
                          />
                          <span>
                            <span className="font-mono text-foreground">{tool.name}</span>
                            {tool.description ? <span className="text-muted-foreground"> — {tool.description}</span> : null}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {loading && !catalog ? (
        <p className="text-xs text-muted-foreground">Loading MCP catalog...</p>
      ) : (
        <>
          {catalog && catalog.recommended.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recommended (Bundled)</h3>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {catalog.recommended.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">v{item.version}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{item.description}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openInstallDialog(item, "recommended")}>
                      Install
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {catalog && catalog.registry.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Official MCP Registry ({catalog.total_matching})
                </h3>
                {catalog.total_matching > PAGE_SIZE && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      Previous
                    </Button>
                    <span>
                      Page {page + 1} of {Math.max(1, Math.ceil(catalog.total_matching / PAGE_SIZE))}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={(page + 1) * PAGE_SIZE >= catalog.total_matching}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </div>
              <div className="divide-y divide-border rounded-md border border-border">
                {catalog.registry.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">v{item.version}</span>
                        {item.is_verified_namespace && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                            Verified
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <p className="truncate text-xs text-muted-foreground">{item.description}</p>
                      )}
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openInstallDialog(item, "registry_verified")}>
                      Review & Install
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
