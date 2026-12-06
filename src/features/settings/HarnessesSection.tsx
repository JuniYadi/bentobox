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
export function HarnessesSection({ onHarnessesChanged, initialEntries }: HarnessesSectionProps) {
  const [entries, setEntries] = useState<HarnessSettingsEntry[] | null>(initialEntries ?? null);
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

  return (
    <section aria-label="Installed harnesses">
      <h2 className="mb-2 font-medium">Installed harnesses</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Authentication is managed by each agent's own login.
      </p>
      {settingsError && <p role="alert" className="text-sm text-destructive">{settingsError}</p>}
      {settingsLoadError && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading harness settings</Button>}

      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Check for harness updates" checked={updateCheck} disabled={savingEnabled !== null} onChange={(event) => void changeUpdateCheck(event.target.checked)} />
        Check for harness updates <span className="text-xs text-muted-foreground">(contacts the npm registry; off by default)</span>
      </label>

      <div className="space-y-3">
        {entries.map((entry) => {
          const status = getHarnessStatus(entry);
          const auth = authMap[entry.harnessId];
          const footer = getFooterText(entry);
          const monogram = getHarnessMonogram(entry.harnessId);

          return (
            <Card key={entry.harnessId} className="gap-0 py-0 shadow-none border-border">
              <CardContent className="p-0">
                <header className="flex items-center gap-2 px-4 pt-3.5 pb-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-grid h-4 w-4 place-items-center rounded bg-secondary text-xs font-medium text-foreground"
                  >
                    {monogram}
                  </span>
                  <span className="font-medium">{entry.displayName}</span>
                  <span className="inline-flex h-5 items-center rounded-md border border-border px-1.5 text-xs text-muted-foreground">
                    {entry.transport === "acp" ? "ACP" : "Native process"}
                  </span>
                  <label className="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" aria-label={`Enable ${entry.displayName}`} checked={enabled[entry.harnessId] !== false} disabled={savingEnabled !== null} onChange={(event) => void changeEnabled(entry.harnessId, event.target.checked)} /> Enabled</label>
                  <div className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-1.5 w-1.5 rounded-full ${
                        status.kind === "ok"
                          ? "text-success bg-current"
                          : status.kind === "warn"
                          ? "text-warning bg-current"
                          : "text-destructive bg-current"
                      }`}
                    />
                    <span>{status.label}</span>
                  </div>
                  {updates[entry.harnessId]?.updateAvailable && <span className="text-xs text-warning">Update v{updates[entry.harnessId].latest}</span>}
                </header>

                <div className="grid gap-3 px-4 py-3">
                  <HarnessUpdateControls harnessId={entry.harnessId} displayName={entry.displayName} detected={entry.detected} info={updates[entry.harnessId]} onLaunched={() => void recheckAuth(entry.harnessId)} />
                  <fieldset disabled={!entry.detected || !entry.runnable} title={!entry.detected || !entry.runnable ? "Harness is unavailable" : undefined}>
                  <label className="text-xs">Default effort <select aria-label={`Default effort for ${entry.displayName}`} disabled={savingEnabled !== null || enabled[entry.harnessId] === false} value={efforts[entry.harnessId] ?? "default"} onChange={(event) => void changeEffort(entry.harnessId, event.target.value)} className="rounded border bg-background px-2 py-1"><option value="default">Agent default</option>{effortOptions(entry.harnessId).map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
                  <details className="text-xs"><summary className="cursor-pointer">Per-model effort defaults</summary><div className="mt-2 flex flex-wrap items-center gap-2"><input aria-label={`Model ID for ${entry.displayName}`} placeholder="Model ID" value={modelDrafts[entry.harnessId] ?? ""} disabled={savingEnabled !== null || enabled[entry.harnessId] === false} onChange={(event) => setModelDrafts((previous) => ({ ...previous, [entry.harnessId]: event.target.value }))} className="rounded border bg-background px-2 py-1" /><select aria-label={`Model effort for ${entry.displayName}`} value={modelChoices[entry.harnessId] ?? "medium"} disabled={savingEnabled !== null || enabled[entry.harnessId] === false} onChange={(event) => setModelChoices((previous) => ({ ...previous, [entry.harnessId]: event.target.value }))} className="rounded border bg-background px-2 py-1">{effortOptions(entry.harnessId).map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select><Button type="button" variant="outline" size="sm" disabled={savingEnabled !== null || enabled[entry.harnessId] === false} onClick={() => void changeModelEffort(entry.harnessId, modelDrafts[entry.harnessId] ?? "", modelChoices[entry.harnessId] ?? "medium")}>Save model default</Button></div>{Object.entries(modelEfforts[entry.harnessId] ?? {}).map(([model, effort]) => <div key={model} className="mt-1 flex items-center gap-2"><span>{model}: {effort}</span><button type="button" disabled={savingEnabled !== null} onClick={() => void changeModelEffort(entry.harnessId, model, null)} aria-label={`Remove effort default for ${model}`}>Remove</button></div>)}</details>
                  <div className="mt-2 text-xs"><Button type="button" variant="outline" size="sm" disabled={savingEnabled !== null || enabled[entry.harnessId] === false} onClick={() => void loadModels(entry.harnessId)}>List models</Button>{modelCatalogs[entry.harnessId] && <div className="mt-1">{modelCatalogs[entry.harnessId].models.length ? modelCatalogs[entry.harnessId].models.map((model) => <button type="button" key={model.id} className="mr-2 underline" onClick={() => setModelDrafts((previous) => ({ ...previous, [entry.harnessId]: model.id }))}>{model.name}</button>) : <span>{catalogMessage(modelCatalogs[entry.harnessId])}</span>}</div>}</div>
                  </fieldset>
                  <label className="text-xs">Concurrency <input type="number" min="1" aria-label={`Concurrency for ${entry.displayName}`} disabled={savingEnabled !== null || enabled[entry.harnessId] === false} value={concurrency[entry.harnessId] ?? "3"} onChange={(event) => setConcurrency((previous) => ({ ...previous, [entry.harnessId]: event.target.value }))} onBlur={() => void saveConcurrency(entry.harnessId)} className="rounded border bg-background px-2 py-1" /></label>
                  <div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={savingEnabled !== null} onClick={() => void recheckAuth(entry.harnessId)}>Re-check detection and authentication</Button>{["claude", "codex", "agy"].includes(entry.harnessId) && <Button type="button" variant="outline" size="sm" disabled={!entry.detected || savingEnabled !== null} onClick={() => void login(entry.harnessId)}>Open login in terminal</Button>}</div>
                  <PathFieldControl
                    harnessId={entry.harnessId}
                    kind="executable"
                    label="Executable"
                    field={entry.executable}
                    placeholder={`/path/to/${entry.harnessId}`}
                    onCommit={(p) => handleCommitPath(entry.harnessId, "executable", p)}
                    onReset={() => handleResetPath(entry.harnessId, "executable")}
                  />

                  {entry.launcher !== null && (
                    <details className="border-t border-border pt-2.5">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        Advanced · adapter launcher
                      </summary>
                      <div className="mt-2.5">
                        <PathFieldControl
                          harnessId={entry.harnessId}
                          kind="launcher"
                          label="Launcher"
                          field={entry.launcher}
                          placeholder="/path/to/npx"
                          onCommit={(p) => handleCommitPath(entry.harnessId, "launcher", p)}
                          onReset={() => handleResetPath(entry.harnessId, "launcher")}
                        />
                        <p className="mt-1 pl-[108px] text-xs text-muted-foreground">
                          {getLauncherHint(entry.harnessId)} The {entry.displayName} binary above is only
                          used for detection and version; the launcher is what starts the agent.
                        </p>
                      </div>
                    </details>
                  )}
                </div>

                <footer className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                  <div>{footer}</div>
                  {entry.detected && (
                    <div className="mt-0.5">
                      Authentication: {auth?.state ?? "unavailable"}
                    </div>
                  )}
                </footer>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
