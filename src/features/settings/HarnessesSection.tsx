import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Skeleton } from "../../components/ui/skeleton";
import { getAuthStatus, startAuthLogin, type AuthStatus } from "../auth/api";
import { agentListModels, type ModelCatalog } from "../agent/api";
import {
  harnessPathClear,
  harnessPathSet,
  harnessSettingsList,
  type HarnessPathKind,
  type HarnessSettingsEntry,
  type PathField,
} from "../harness-paths/api";
import { getHarnessMonogram } from "../harness-paths/monogram";
import { harnessCheckUpdates, type HarnessUpdateInfo } from "../harness-update/api";
import { HarnessUpdateControls } from "../harness-update/HarnessUpdateControls";
import { settingsGetAll, settingsSet } from "./api";
import { parseModelEfforts, type ModelEffortOverrides } from "./model-efforts";

/** @adr ADR-0025.D1 */
export type HarnessCardStatus = "ok" | "warn" | "bad";

/** @adr ADR-0025.D1 */
export function getHarnessStatus(entry: HarnessSettingsEntry): {
  kind: HarnessCardStatus;
  label: "Detected" | "Detected · not runnable" | "Not found";
} {
  if (!entry.detected) {
    return { kind: "bad", label: "Not found" };
  }
  if (!entry.runnable) {
    return { kind: "warn", label: "Detected · not runnable" };
  }
  return { kind: "ok", label: "Detected" };
}

/** @adr ADR-0025.D1 */
export function getPathTag(field: PathField): { tag: "None" | "Custom" | "Auto"; isCustom: boolean } {
  if (field.override) {
    return { tag: "Custom", isCustom: true };
  }
  if (field.auto) {
    return { tag: "Auto", isCustom: false };
  }
  return { tag: "None", isCustom: false };
}

/** @adr ADR-0025.D1 */
export function isResetEnabled(field: PathField): boolean {
  return field.override !== null;
}

/** @adr ADR-0025.D1 */
export function getFooterText(entry: HarnessSettingsEntry): string {
  let mainText = "";
  if (entry.version) {
    const via = entry.executable.override ? "custom path" : "found on login-shell PATH";
    mainText = `v${entry.version} · ${via}`;
  } else {
    mainText = `Nothing named “${entry.harnessId}” on the login-shell PATH`;
  }

  const notes: string[] = [];
  if (entry.launchNote) {
    notes.push(entry.launchNote);
  }
  if (entry.transport === "native_process" && !entry.runnable) {
    notes.push(`${entry.displayName} uses a native process transport, which BentoBox cannot run yet`);
  }

  if (notes.length === 0) {
    return mainText;
  }
  return `${mainText} · ${notes.join(" · ")}`;
}

/** @adr ADR-0025.D1 */
export function getLauncherHint(harnessId: string): string {
  switch (harnessId.toLowerCase()) {
    case "claude":
      return "Runs @agentclientprotocol/claude-agent-acp. Downloads the adapter on first use.";
    case "codex":
      return "Runs @agentclientprotocol/codex-acp. Downloads the adapter on first use.";
    default:
      return "Launcher used to start the agent adapter.";
  }
}

interface PathFieldControlProps {
  harnessId: string;
  kind: HarnessPathKind;
  label: string;
  field: PathField;
  placeholder: string;
  onCommit: (path: string) => Promise<void>;
  onReset: () => Promise<void>;
}

function PathFieldControl({
  harnessId,
  kind,
  label,
  field,
  placeholder,
  onCommit,
  onReset,
}: PathFieldControlProps) {
  const effectiveValue = field.override ?? field.effective ?? field.auto ?? "";
  const [draft, setDraft] = useState(effectiveValue);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<"ok" | "err" | "busy" | null>(null);
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    setDraft(effectiveValue);
  }, [effectiveValue]);

  const tag = getPathTag(field);
  const canReset = isResetEnabled(field) && !isPending;
  const inputId = `${harnessId}-${kind}`;

  async function handleCommit(value: string) {
    const trimmed = value.trim();
    if (trimmed === effectiveValue) {
      return;
    }
    if (!trimmed) {
      setDraft(effectiveValue);
      return;
    }

    setIsPending(true);
    setStatusKind("busy");
    setStatusText(`Checking ${trimmed} --version …`);

    try {
      await onCommit(trimmed);
      setStatusKind("ok");
      setStatusText(`✓ path verified and saved`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusKind("err");
      setStatusText(message || "✕ Not an executable file, or --version failed. Nothing was saved.");
      setDraft(effectiveValue);
    } finally {
      setIsPending(false);
    }
  }

  async function handleBrowse() {
    if (isPending) return;
    try {
      const selected = await open({
        multiple: false,
        directory: false,
      });
      if (typeof selected === "string" && selected.trim()) {
        setDraft(selected);
        await handleCommit(selected);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusKind("err");
      setStatusText(message ? `Unable to open file browser: ${message}` : "Unable to open file browser");
    }
  }

  async function handleReset() {
    if (!canReset) return;
    setIsPending(true);
    try {
      await onReset();
      setStatusKind(null);
      setStatusText(null);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusKind("err");
      setStatusText(message || "Unable to reset path");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div className="grid grid-cols-[96px_1fr] items-start gap-3">
      <label htmlFor={inputId} className="pt-1.5 text-xs text-muted-foreground">
        {label}
      </label>
      <div>
        <div className="flex items-center gap-1.5">
          <div
            className={`flex h-7 flex-1 items-center gap-1.5 rounded-md border bg-background px-2.5 ${
              statusKind === "err" ? "border-destructive" : "border-border"
            }`}
          >
            <input
              id={inputId}
              type="text"
              value={draft}
              placeholder={placeholder}
              spellCheck={false}
              autoComplete="off"
              disabled={isPending}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (draft !== effectiveValue) {
                  void handleCommit(draft);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              className="flex-1 min-w-0 bg-transparent text-xs font-mono outline-none"
            />
            <span
              className={`shrink-0 rounded border px-1.5 text-xs leading-4 ${
                tag.isCustom
                  ? "border-ring text-foreground"
                  : "border-border text-muted-foreground"
              }`}
            >
              {tag.tag}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={() => void handleBrowse()}
            className="h-7 text-xs"
          >
            Browse…
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canReset}
            onClick={() => void handleReset()}
            className="h-7 border border-dashed border-border text-xs text-muted-foreground hover:text-foreground"
          >
            Reset
          </Button>
        </div>
        <div
          aria-live="polite"
          className={`mt-1 min-h-4 text-xs ${
            statusKind === "ok"
              ? "text-muted-foreground"
              : statusKind === "err"
              ? "text-destructive"
              : "text-muted-foreground"
          }`}
        >
          {statusText}
        </div>
      </div>
    </div>
  );
}

/** @adr ADR-0025.D1 */
export interface HarnessesSectionProps {
  onHarnessesChanged?: () => void;
  initialEntries?: HarnessSettingsEntry[];
}

function catalogMessage(catalog: ModelCatalog): string {
  if (catalog.note) return catalog.note;
  switch (catalog.status) {
    case "auth_required": return "Sign in to list models.";
    case "timeout": return "Model discovery timed out.";
    case "unavailable": return "Model discovery is unavailable.";
    case "unadvertised": return "Model selection is not advertised by this agent.";
    default: return "No models advertised.";
  }
}

/** @adr ADR-0025.D1 */
/** @adr ADR-0030.D3 */
/** @adr ADR-0033.D1 */
/** @adr ADR-0033.D2 */
/** @adr ADR-0033.D3 */
/** @adr ADR-0045.D4 */
/** @adr ADR-0077.D1 */
/** @adr ADR-0077.D2 */
export function HarnessesSection({ onHarnessesChanged, initialEntries }: HarnessesSectionProps) {
  const [entries, setEntries] = useState<HarnessSettingsEntry[] | null>(initialEntries ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(initialEntries?.[0]?.harnessId ?? null);
  const [authMap, setAuthMap] = useState<Record<string, AuthStatus | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [efforts, setEfforts] = useState<Record<string, string>>({});
  const [concurrency, setConcurrency] = useState<Record<string, string>>({});
  const [modelEfforts, setModelEfforts] = useState<ModelEffortOverrides>({});
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({});
  const [modelChoices, setModelChoices] = useState<Record<string, string>>({});
  const [modelCatalogs, setModelCatalogs] = useState<Record<string, ModelCatalog>>({});
  const modelGenerations = useRef<Record<string, number>>({});
  const [savingEnabled, setSavingEnabled] = useState<string | null>("loading");
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsLoadError, setSettingsLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [updateCheck, setUpdateCheck] = useState(false);
  const [updates, setUpdates] = useState<Record<string, HarnessUpdateInfo>>({});

  useEffect(() => {
    setSettingsLoadError(false); setSavingEnabled("loading"); setError(null);
    void settingsGetAll().then((values) => {
      if (active) setEnabled(Object.fromEntries(Object.entries(values).filter(([key, value]) => key.startsWith("harness.") && key.endsWith(".enabled") && typeof value === "boolean").map(([key, value]) => [key.slice(8, -8), value as boolean])));
      if (active) setEfforts(Object.fromEntries(Object.entries(values).filter(([key, value]) => key.startsWith("harness.") && key.endsWith(".effort") && typeof value === "string").map(([key, value]) => [key.slice(8, -7), value as string])));
      if (active) setConcurrency(Object.fromEntries(Object.entries(values).filter(([key, value]) => key.startsWith("harness.") && key.endsWith(".concurrency") && typeof value === "string").map(([key, value]) => [key.slice(8, -12), value as string])));
      if (active) { setModelEfforts(parseModelEfforts(values["harness.model_efforts"])); setSavingEnabled(null); setSettingsError(null); }
      // ADR-0055.D3: the lookup only runs when the user opted in.
      const checking = values["harness.update_check"] === true;
      if (active) setUpdateCheck(checking);
      if (checking) void loadUpdates(false, () => active);
    }).catch((cause) => { if (active) { setSettingsError(String(cause)); setSettingsLoadError(true); } });
    let active = true;
    harnessSettingsList()
      .then(async (list) => {
        if (!active) return;
        setEntries(list);

        const authResults = await Promise.all(
          list
            .filter((item) => item.detected)
            .map(async (item) => {
              try {
                const auth = await getAuthStatus(item.harnessId);
                return [item.harnessId, auth] as const;
              } catch {
                return [item.harnessId, null] as const;
              }
            })
        );
        if (active) {
          setAuthMap(Object.fromEntries(authResults));
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      active = false;
    };
  }, [retry]);

  /** @adr ADR-0055.D3 */
  async function loadUpdates(force: boolean, current: () => boolean = () => true) {
    try {
      const list = await harnessCheckUpdates(force);
      if (current()) setUpdates(Object.fromEntries(list.map((item) => [item.harnessId, item])));
    } catch { /* ADR-0055.D3: a failed check is silent */ }
  }
  async function changeUpdateCheck(value: boolean) {
    setSavingEnabled("update-check");
    try {
      await settingsSet("harness.update_check", value);
      setUpdateCheck(value); setSettingsError(null);
      if (value) await loadUpdates(false); else setUpdates({});
    } catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  async function changeEnabled(id: string, value: boolean) {
    setSavingEnabled(id);
    try {
      await settingsSet(`harness.${id}.enabled`, value);
      setEnabled((previous) => ({ ...previous, [id]: value }));
      setSettingsError(null);
      onHarnessesChanged?.();
    } catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  /** Base effort ids plus whatever the agent advertised, retaining a stored value the catalog omits. */
  function effortOptions(id: string): string[] {
    const base = ["low", "medium", "high"];
    const advertised = (modelCatalogs[id]?.effort?.options ?? []).map((option) => option.id);
    const stored = efforts[id];
    return Array.from(new Set([...base, ...advertised, ...(stored && stored !== "default" ? [stored] : [])]));
  }

  async function changeEffort(id: string, value: string) {
    setSavingEnabled(id);
    try { await settingsSet(`harness.${id}.effort`, value); setEfforts((previous) => ({ ...previous, [id]: value })); setSettingsError(null); }
    catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  async function changeModelEffort(id: string, model: string, effort: string | null) {
    const name = model.trim();
    if (!name) { setSettingsError("Enter a model ID."); return; }
    const models = { ...modelEfforts[id] };
    if (effort === null) delete models[name]; else models[name] = effort;
    const next = { ...modelEfforts, [id]: models };
    if (!Object.keys(models).length) delete next[id];
    setSavingEnabled(id);
    try { await settingsSet("harness.model_efforts", JSON.stringify(next)); setModelEfforts(next); setModelDrafts((previous) => ({ ...previous, [id]: "" })); setSettingsError(null); }
    catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  async function loadModels(id: string) {
    const generation = modelGenerations.current[id] ?? 0;
    setSavingEnabled(id);
    try { const catalog = await agentListModels(id, true); if ((modelGenerations.current[id] ?? 0) === generation) { setModelCatalogs((previous) => ({ ...previous, [id]: catalog })); setSettingsError(null); } }
    catch (cause) { if ((modelGenerations.current[id] ?? 0) === generation) setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  async function saveConcurrency(id: string) {
    const value = concurrency[id] ?? "3";
    if (!/^[1-9]\d*$/.test(value) || Number(value) > 4294967295) { setSettingsError("Concurrency must be a positive integer."); return; }
    setSavingEnabled(id);
    try { await settingsSet(`harness.${id}.concurrency`, value); setSettingsError(null); }
    catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }

  async function login(id: string) {
    setSavingEnabled(id);
    try { await startAuthLogin(id); setSettingsError(null); }
    catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }
  async function recheckAuth(id: string) {
    setSavingEnabled(id);
    try {
      const updated = (await harnessSettingsList()).find((entry) => entry.harnessId === id);
      if (!updated) throw new Error("Harness is no longer registered");
      replaceEntry(updated);
      invalidateModels(id);
      const auth = updated.detected ? await getAuthStatus(id) : null;
      setAuthMap((previous) => ({ ...previous, [id]: auth }));
      setSettingsError(null);
      onHarnessesChanged?.();
      if (updateCheck) await loadUpdates(true);
    }
    catch (cause) { setSettingsError(String(cause)); }
    finally { setSavingEnabled(null); }
  }



  function replaceEntry(updated: HarnessSettingsEntry) {
    setEntries((prev) =>
      prev ? prev.map((entry) => (entry.harnessId === updated.harnessId ? updated : entry)) : [updated]
    );
  }
  function invalidateModels(id: string) {
    modelGenerations.current[id] = (modelGenerations.current[id] ?? 0) + 1;
    setModelCatalogs((previous) => { const next = { ...previous }; delete next[id]; return next; });
  }

  async function handleCommitPath(harnessId: string, kind: HarnessPathKind, newPath: string) {
    const updated = await harnessPathSet(harnessId, kind, newPath);
    replaceEntry(updated);
    invalidateModels(harnessId);
    onHarnessesChanged?.();
    if (kind === "executable") {
      const auth = updated.detected ? await getAuthStatus(harnessId).catch(() => null) : null;
      setAuthMap((prev) => ({ ...prev, [harnessId]: auth }));
    }
  }

  async function handleResetPath(harnessId: string, kind: HarnessPathKind) {
    const updated = await harnessPathClear(harnessId, kind);
    replaceEntry(updated);
    invalidateModels(harnessId);
    onHarnessesChanged?.();
    if (kind === "executable") {
      const auth = updated.detected ? await getAuthStatus(harnessId).catch(() => null) : null;
      setAuthMap((prev) => ({ ...prev, [harnessId]: auth }));
    }
  }

  if (error) {
    return (
      <section aria-label="Installed harnesses">
        <h2 className="mb-2 font-medium">Installed harnesses</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Authentication is managed by each agent's own login.
        </p>
        <p role="alert" className="text-sm text-destructive">
          Unable to detect harnesses: {error}
        </p>
        <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry detection</Button>
      </section>
    );
  }

  if (entries === null) {
    return (
      <section aria-label="Installed harnesses">
        <h2 className="mb-2 font-medium">Installed harnesses</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Authentication is managed by each agent's own login.
        </p>
        <div className="space-y-3" role="status" aria-label="Loading harnesses" aria-busy="true">
          {Array.from({ length: 5 }, (_, index) => (
            <Card key={index} className="gap-0 py-0 shadow-none" aria-hidden="true">
              <CardContent className="space-y-3 p-4">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    );
  }

  if (entries.length === 0) {
    return (
      <section aria-label="Installed harnesses">
        <h2 className="mb-2 font-medium">Installed harnesses</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Authentication is managed by each agent's own login.
        </p>
        <p className="text-sm text-muted-foreground">No harnesses detected.</p>
      </section>
    );
  }

  const selectedEntry =
    entries.find((entry) => entry.harnessId === selectedId) ?? entries[0];
  const selectedStatus = getHarnessStatus(selectedEntry);
  const selectedAuth = authMap[selectedEntry.harnessId];
  const selectedFooter = getFooterText(selectedEntry);
  const selectedMonogram = getHarnessMonogram(selectedEntry.harnessId);
  const selectedEnabled = enabled[selectedEntry.harnessId] !== false;
  const selectedEffortOverrides = Object.entries(modelEfforts[selectedEntry.harnessId] ?? {});
  const hasCustomPath = Boolean(selectedEntry.executable.override || selectedEntry.launcher?.override);

  return (
    <section aria-label="Installed harnesses">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Installed harnesses</h2>
          <p className="text-sm text-muted-foreground">
            Authentication is managed by each agent's own login.
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            aria-label="Check for harness updates"
            checked={updateCheck}
            disabled={savingEnabled !== null}
            onChange={(event) => void changeUpdateCheck(event.target.checked)}
          />
          <span>Check for harness updates</span>
        </label>
      </div>

      {settingsError && <p role="alert" className="mb-3 text-sm text-destructive">{settingsError}</p>}
      {settingsLoadError && (
        <Button className="mb-3" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
          Retry loading harness settings
        </Button>
      )}

      <div className="grid items-start gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Harness list" className="space-y-1">
          {entries.map((entry) => {
            const status = getHarnessStatus(entry);
            const monogram = getHarnessMonogram(entry.harnessId);
            const isSelected = entry.harnessId === selectedEntry.harnessId;
            const isEnabled = enabled[entry.harnessId] !== false;
            const updateInfo = updates[entry.harnessId];

            return (
              <button
                key={entry.harnessId}
                type="button"
                aria-label={`Select ${entry.displayName}`}
                aria-pressed={isSelected}
                onClick={() => setSelectedId(entry.harnessId)}
                className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                  isSelected
                    ? "border-ring bg-accent/60 text-foreground"
                    : "border-transparent hover:border-border hover:bg-accent/30 text-foreground"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-grid h-5 w-5 shrink-0 place-items-center rounded bg-secondary text-xs font-medium text-foreground"
                >
                  {monogram}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-sm font-medium">{entry.displayName}</span>
                    {!isEnabled && (
                      <span className="shrink-0 text-[11px] text-muted-foreground">Off</span>
                    )}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                        status.kind === "ok"
                          ? "text-success bg-current"
                          : status.kind === "warn"
                          ? "text-warning bg-current"
                          : "text-destructive bg-current"
                      }`}
                    />
                    <span className="truncate">
                      {!entry.detected || !entry.runnable
                        ? status.label
                        : entry.version
                        ? `v${entry.version}`
                        : status.label}
                    </span>
                    {updateInfo?.updateAvailable && (
                      <span className="ml-auto shrink-0 text-warning">Update</span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>

        <Card key={selectedEntry.harnessId} className="gap-0 py-0 shadow-none border-border">
          <CardContent className="p-0">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-grid h-6 w-6 place-items-center rounded bg-secondary text-xs font-medium text-foreground"
                >
                  {selectedMonogram}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{selectedEntry.displayName}</span>
                    <span className="inline-flex h-5 items-center rounded-md border border-border px-1.5 text-xs text-muted-foreground">
                      {selectedEntry.transport === "acp" ? "ACP" : "Native process"}
                    </span>
                    {updates[selectedEntry.harnessId]?.updateAvailable && (
                      <span className="text-xs text-warning">
                        Update v{updates[selectedEntry.harnessId].latest}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-1.5 w-1.5 rounded-full ${
                        selectedStatus.kind === "ok"
                          ? "text-success bg-current"
                          : selectedStatus.kind === "warn"
                          ? "text-warning bg-current"
                          : "text-destructive bg-current"
                      }`}
                    />
                    <span>{selectedStatus.label}</span>
                    {selectedEntry.version && <span>· v{selectedEntry.version}</span>}
                    {selectedEntry.detected && (
                      <span>· {selectedAuth?.state ?? "unavailable"}</span>
                    )}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  aria-label={`Enable ${selectedEntry.displayName}`}
                  checked={selectedEnabled}
                  disabled={savingEnabled !== null}
                  onChange={(event) => void changeEnabled(selectedEntry.harnessId, event.target.checked)}
                />
                Enabled
              </label>
            </header>

            <div className="grid gap-4 p-4">
              <HarnessUpdateControls
                harnessId={selectedEntry.harnessId}
                displayName={selectedEntry.displayName}
                detected={selectedEntry.detected}
                info={updates[selectedEntry.harnessId]}
                onLaunched={() => void recheckAuth(selectedEntry.harnessId)}
              />

              <fieldset
                disabled={!selectedEntry.detected || !selectedEntry.runnable}
                title={!selectedEntry.detected || !selectedEntry.runnable ? "Harness is unavailable" : undefined}
                className="grid gap-3"
              >
                <div className="grid grid-cols-[120px_1fr] items-center gap-3 text-xs">
                  <label htmlFor={`${selectedEntry.harnessId}-effort`} className="text-muted-foreground">
                    Default effort
                  </label>
                  <select
                    id={`${selectedEntry.harnessId}-effort`}
                    aria-label={`Default effort for ${selectedEntry.displayName}`}
                    disabled={savingEnabled !== null || !selectedEnabled}
                    value={efforts[selectedEntry.harnessId] ?? "default"}
                    onChange={(event) => void changeEffort(selectedEntry.harnessId, event.target.value)}
                    className="h-7 w-full max-w-[220px] rounded border border-border bg-background px-2 text-xs"
                  >
                    <option value="default">Agent default</option>
                    {effortOptions(selectedEntry.harnessId).map((value) => (
                      <option key={value} value={value}>
                        {value[0].toUpperCase() + value.slice(1)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-[120px_1fr] items-center gap-3 text-xs">
                  <label htmlFor={`${selectedEntry.harnessId}-concurrency`} className="text-muted-foreground">
                    Concurrency
                  </label>
                  <input
                    id={`${selectedEntry.harnessId}-concurrency`}
                    type="number"
                    min="1"
                    aria-label={`Concurrency for ${selectedEntry.displayName}`}
                    disabled={savingEnabled !== null || !selectedEnabled}
                    value={concurrency[selectedEntry.harnessId] ?? "3"}
                    onChange={(event) =>
                      setConcurrency((previous) => ({ ...previous, [selectedEntry.harnessId]: event.target.value }))
                    }
                    onBlur={() => void saveConcurrency(selectedEntry.harnessId)}
                    className="h-7 w-full max-w-[220px] rounded border border-border bg-background px-2 text-xs"
                  />
                </div>

                <details className="border-t border-border pt-3 text-xs">
                  <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                    Models &amp; per-model effort
                    {selectedEffortOverrides.length > 0 && (
                      <span className="ml-2 font-normal">({selectedEffortOverrides.length})</span>
                    )}
                  </summary>
                  <div className="mt-3 space-y-3">
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savingEnabled !== null || !selectedEnabled}
                        onClick={() => void loadModels(selectedEntry.harnessId)}
                      >
                        List models
                      </Button>
                      {modelCatalogs[selectedEntry.harnessId] && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {modelCatalogs[selectedEntry.harnessId].models.length ? (
                            modelCatalogs[selectedEntry.harnessId].models.map((model) => (
                              <button
                                type="button"
                                key={model.id}
                                className="underline"
                                onClick={() =>
                                  setModelDrafts((previous) => ({
                                    ...previous,
                                    [selectedEntry.harnessId]: model.id,
                                  }))
                                }
                              >
                                {model.name}
                              </button>
                            ))
                          ) : (
                            <span className="text-muted-foreground">
                              {catalogMessage(modelCatalogs[selectedEntry.harnessId])}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        aria-label={`Model ID for ${selectedEntry.displayName}`}
                        placeholder="Model ID"
                        value={modelDrafts[selectedEntry.harnessId] ?? ""}
                        disabled={savingEnabled !== null || !selectedEnabled}
                        onChange={(event) =>
                          setModelDrafts((previous) => ({
                            ...previous,
                            [selectedEntry.harnessId]: event.target.value,
                          }))
                        }
                        className="h-7 rounded border border-border bg-background px-2"
                      />
                      <select
                        aria-label={`Model effort for ${selectedEntry.displayName}`}
                        value={modelChoices[selectedEntry.harnessId] ?? "medium"}
                        disabled={savingEnabled !== null || !selectedEnabled}
                        onChange={(event) =>
                          setModelChoices((previous) => ({
                            ...previous,
                            [selectedEntry.harnessId]: event.target.value,
                          }))
                        }
                        className="h-7 rounded border border-border bg-background px-2"
                      >
                        {effortOptions(selectedEntry.harnessId).map((value) => (
                          <option key={value} value={value}>
                            {value[0].toUpperCase() + value.slice(1)}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savingEnabled !== null || !selectedEnabled}
                        onClick={() =>
                          void changeModelEffort(
                            selectedEntry.harnessId,
                            modelDrafts[selectedEntry.harnessId] ?? "",
                            modelChoices[selectedEntry.harnessId] ?? "medium"
                          )
                        }
                      >
                        Save model default
                      </Button>
                    </div>

                    {selectedEffortOverrides.length > 0 && (
                      <div className="space-y-1">
                        {selectedEffortOverrides.map(([model, effort]) => (
                          <div key={model} className="flex items-center gap-2">
                            <span>
                              {model}: {effort}
                            </span>
                            <button
                              type="button"
                              disabled={savingEnabled !== null}
                              onClick={() => void changeModelEffort(selectedEntry.harnessId, model, null)}
                              aria-label={`Remove effort default for ${model}`}
                              className="text-muted-foreground underline hover:text-foreground"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </details>
              </fieldset>

              <details className="border-t border-border pt-3 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                  Connection &amp; paths
                  {hasCustomPath && <span className="ml-2 font-normal">(Custom)</span>}
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={savingEnabled !== null}
                      onClick={() => void recheckAuth(selectedEntry.harnessId)}
                    >
                      Re-check detection and authentication
                    </Button>
                    {["claude", "codex", "agy"].includes(selectedEntry.harnessId) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!selectedEntry.detected || savingEnabled !== null}
                        onClick={() => void login(selectedEntry.harnessId)}
                      >
                        Open login in terminal
                      </Button>
                    )}
                  </div>

                  <PathFieldControl
                    harnessId={selectedEntry.harnessId}
                    kind="executable"
                    label="Executable"
                    field={selectedEntry.executable}
                    placeholder={`/path/to/${selectedEntry.harnessId}`}
                    onCommit={(p) => handleCommitPath(selectedEntry.harnessId, "executable", p)}
                    onReset={() => handleResetPath(selectedEntry.harnessId, "executable")}
                  />

                  {selectedEntry.launcher !== null && (
                    <details className="border-t border-border pt-2.5">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        Advanced · adapter launcher
                      </summary>
                      <div className="mt-2.5">
                        <PathFieldControl
                          harnessId={selectedEntry.harnessId}
                          kind="launcher"
                          label="Launcher"
                          field={selectedEntry.launcher}
                          placeholder="/path/to/npx"
                          onCommit={(p) => handleCommitPath(selectedEntry.harnessId, "launcher", p)}
                          onReset={() => handleResetPath(selectedEntry.harnessId, "launcher")}
                        />
                        <p className="mt-1 pl-[108px] text-xs text-muted-foreground">
                          {getLauncherHint(selectedEntry.harnessId)} The {selectedEntry.displayName} binary above
                          is only used for detection and version; the launcher is what starts the agent.
                        </p>
                      </div>
                    </details>
                  )}

                  <div className="border-t border-border pt-2.5 text-muted-foreground">
                    <div>{selectedFooter}</div>
                    {selectedEntry.detected && (
                      <div className="mt-0.5">
                        Authentication: {selectedAuth?.state ?? "unavailable"}
                      </div>
                    )}
                  </div>
                </div>
              </details>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
