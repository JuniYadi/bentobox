import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { getAuthStatus, type AuthStatus } from "../auth/api";
import {
  harnessPathClear,
  harnessPathSet,
  harnessSettingsList,
  type HarnessPathKind,
  type HarnessSettingsEntry,
  type PathField,
} from "../harness-paths/api";

/** @adr ADR-0025.D1 */
export type HarnessCardStatus = "ok" | "warn" | "bad";

/** @adr ADR-0025.D1 */
export function getHarnessMonogram(harnessId: string): string {
  switch (harnessId.toLowerCase()) {
    case "claude":
      return "Cl";
    case "codex":
      return "Cx";
    case "omp":
      return "om";
    case "opencode":
      return "Op";
    case "pi":
      return "pi";
    default:
      return harnessId.slice(0, 2);
  }
}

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
    } catch {
      // User canceled browse or dialog error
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

/** @adr ADR-0025.D1 */
export function HarnessesSection({ onHarnessesChanged, initialEntries }: HarnessesSectionProps) {
  const [entries, setEntries] = useState<HarnessSettingsEntry[] | null>(initialEntries ?? null);
  const [authMap, setAuthMap] = useState<Record<string, AuthStatus | null>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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
  }, []);

  function replaceEntry(updated: HarnessSettingsEntry) {
    setEntries((prev) =>
      prev ? prev.map((entry) => (entry.harnessId === updated.harnessId ? updated : entry)) : [updated]
    );
  }

  async function handleCommitPath(harnessId: string, kind: HarnessPathKind, newPath: string) {
    const updated = await harnessPathSet(harnessId, kind, newPath);
    replaceEntry(updated);
    if (updated.detected && !authMap[harnessId]) {
      try {
        const auth = await getAuthStatus(harnessId);
        setAuthMap((prev) => ({ ...prev, [harnessId]: auth }));
      } catch {
        // Auth status remains null
      }
    }
    onHarnessesChanged?.();
  }

  async function handleResetPath(harnessId: string, kind: HarnessPathKind) {
    const updated = await harnessPathClear(harnessId, kind);
    replaceEntry(updated);
    onHarnessesChanged?.();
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
        <p className="text-sm text-muted-foreground">Loading harnesses…</p>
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
                </header>

                <div className="grid gap-3 px-4 py-3">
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
