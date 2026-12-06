import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import type { DetectedHarness, EffortCatalog, ModelCatalog } from "../agent/api";
import { favoriteAdd, favoriteRemove, favoritesList, type Favorite } from "../favorites/api";
import { harnessSettingsList, type HarnessSettingsEntry } from "../harness-paths/api";
import { getHarnessMonogram } from "../harness-paths/monogram";
import { settingsGetAll } from "../settings/api";
import { parseModelEfforts, type ModelEffortOverrides } from "../settings/model-efforts";
import { getModelDisplayName, modelPickerState } from "../session/composer";
import { computeFlyoutPosition, effortChoices, favoriteRows, pickerRows, retainEffort, searchHarnesses, type FlyoutPosition, type PickerHarness, type PickerRow } from "./logic";
import { favoriteTarget, type ModelTarget } from "./selection";

/** @adr ADR-0032.D1 */
export interface ComposerPickerProps {
  harnesses: DetectedHarness[];
  selectedHarness: string | null;
  model: string | null;
  effort: string | null;
  catalogs: Record<string, ModelCatalog | "loading" | "error" | undefined>;
  liveEffort?: EffortCatalog | null;
  live?: boolean;
  onProbe: (id: string, refresh?: boolean) => void;
  onSelect: (harness: string, model: ModelTarget, effort: string | null) => void;
  onFavoriteSelect?: (harness: string, model: ModelTarget, effort: string | null) => void;
  onEffort: (harness: string, model: ModelTarget, effort: string | null) => void;
  onSettings: () => void;
  openPickerSignal?: number;
  onPickerSignalHandled?: () => void;
}

/** @adr ADR-0032.D1 */
export function ComposerPicker(props: ComposerPickerProps) {
  const [open, setOpen] = useState(false);
  const [browse, setBrowse] = useState(props.selectedHarness ?? "favorites");
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [disabledHarnesses, setDisabledHarnesses] = useState<Set<string>>(new Set());
  const [defaultEfforts, setDefaultEfforts] = useState<Record<string, string>>({});
  const [modelEfforts, setModelEfforts] = useState<ModelEffortOverrides>({});
  const [settings, setSettings] = useState<HarnessSettingsEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<PickerRow | null>(null);
  const [position, setPosition] = useState<FlyoutPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLElement | null>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const restoringFocus = useRef(false);
  const catalogFor = (id: string) => { const value = props.catalogs[id]; return value && typeof value !== "string" ? value : null; };
  const canProbe = (id: string) => {
    const setting = settings.find((item) => item.harnessId === id);
    return setting ? setting.detected && setting.runnable : props.harnesses.some((item) => item.capabilities.harness_id === id && item.runnable);
  };
  const entries: PickerHarness[] = (settings.length ? [...settings.map((entry) => ({ id: entry.harnessId, name: entry.displayName })), ...props.harnesses.filter((h) => h.capabilities.harness_id.startsWith("custom-")).map((h) => ({ id: h.capabilities.harness_id, name: h.capabilities.display_name }))] : props.harnesses.map((h) => ({ id: h.capabilities.harness_id, name: h.capabilities.display_name }))).filter((entry) => !disabledHarnesses.has(entry.id)).map((entry) => ({ ...entry, catalog: catalogFor(entry.id) }));
  const selected = entries.find((entry) => entry.id === props.selectedHarness);
  const browsed = entries.find((entry) => entry.id === browse);
  const groups = searchHarnesses(entries.filter((entry) => canProbe(entry.id) && entry.catalog?.status === "ready"), query);
  const rows = query.trim() ? groups.flatMap((group) => group.rows) : browse === "favorites" ? favoriteRows(entries, favorites) : browsed ? pickerRows(browsed, favorites) : [];
  const effortFor = (id: string) => id === props.selectedHarness && props.liveEffort !== undefined ? props.liveEffort : catalogFor(id)?.effort;
  const flyEffort = highlight && !highlight.favorite ? effortFor(highlight.harness) : null;
  const updatePosition = () => {
    if (!rowRef.current || !listRef.current || !popRef.current) return;
    const next = computeFlyoutPosition({ rowRect: rowRef.current.getBoundingClientRect(), listRect: listRef.current.getBoundingClientRect(), popoverRect: popRef.current.getBoundingClientRect(), flyoutSize: { width: flyRef.current?.offsetWidth || 216, height: flyRef.current?.offsetHeight || 180 }, viewport: { width: window.innerWidth, height: window.innerHeight } });
    if (!next.visible) { setHighlight(null); setPosition(null); } else setPosition(next);
  };
  useEffect(() => { if (props.openPickerSignal) setOpen(true); }, [props.openPickerSignal]);
  useEffect(() => { if (open && props.openPickerSignal) { popRef.current?.querySelector<HTMLInputElement>("input")?.focus(); props.onPickerSignalHandled?.(); } }, [open, props.openPickerSignal]);
  useEffect(() => { if (!open) return; void favoritesList().then(setFavorites).catch((reason) => setError(String(reason))); void harnessSettingsList().then(setSettings).catch(() => {}); void settingsGetAll().then((values) => { setDisabledHarnesses(new Set(Object.entries(values).filter(([key, value]) => key.startsWith("harness.") && key.endsWith(".enabled") && value === false).map(([key]) => key.slice(8, -8)))); setDefaultEfforts(Object.fromEntries(Object.entries(values).filter(([key, value]) => key.startsWith("harness.") && key.endsWith(".effort") && typeof value === "string" && value !== "default").map(([key, value]) => [key.slice(8, -7), value as string]))); setModelEfforts(parseModelEfforts(values["harness.model_efforts"])); }).catch((reason) => setError(String(reason))); }, [open]);
  useEffect(() => { if (open) searchRef.current?.focus(); else { setHighlight(null); setPosition(null); } }, [open]);
  useEffect(() => { if (!open || query.trim() || browse === "favorites" || props.catalogs[browse] || !canProbe(browse)) return; props.onProbe(browse); }, [open, query, browse, props.catalogs, props.onProbe, props.harnesses, settings]);
  useEffect(() => { if (!open || !query.trim()) return; for (const entry of entries) if (!props.catalogs[entry.id] && canProbe(entry.id)) props.onProbe(entry.id); }, [open, query, props.catalogs, props.onProbe, props.harnesses, settings]);
  useEffect(() => { if (!open || query.trim() || browse !== "favorites") return; const requested = new Set<string>(); for (const favorite of favorites) if (!props.catalogs[favorite.harness] && !requested.has(favorite.harness) && canProbe(favorite.harness)) { requested.add(favorite.harness); props.onProbe(favorite.harness); } }, [open, query, browse, favorites, props.catalogs, props.onProbe, props.harnesses, settings]);
  useEffect(() => { if (!highlight || !flyEffort || flyEffort.kind !== "select") { setPosition(null); return; } updatePosition(); window.addEventListener("resize", updatePosition); return () => window.removeEventListener("resize", updatePosition); }, [highlight, flyEffort]);
  useEffect(() => { if (position && flyRef.current) updatePosition(); }, [Boolean(position)]);
  useEffect(() => { if (!open) return; const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node) && !flyRef.current?.contains(event.target as Node)) setOpen(false); }; document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close); }, [open]);
  const selectEffort = (harness: string, model: string | null, effort: string | null) => props.onEffort(harness, model === null ? { kind: "agent-default" } : model, effort);
  const setRow = (row: PickerRow, element: HTMLElement) => { if (!restoringFocus.current) { rowRef.current = element; setHighlight(row); } };
  const choose = (row: PickerRow) => {
    const catalog = catalogFor(row.harness);
    const liveCatalog = catalog && row.harness === props.selectedHarness && props.liveEffort !== undefined ? { ...catalog, effort: props.liveEffort } : catalog;
    if (row.favorite) {
      const target = favoriteTarget(row.favorite, liveCatalog);
      (props.onFavoriteSelect ?? props.onSelect)(row.harness, target.kind === "agent-default" || target.model === null ? { kind: "agent-default" } : target.model, target.effort);
    } else {
      const sameModel = row.harness === props.selectedHarness && row.model === props.model;
      const requestedEffort = sameModel ? props.effort : (row.model && modelEfforts[row.harness]?.[row.model]) || (row.harness === props.selectedHarness ? props.effort : defaultEfforts[row.harness]) || null;
      const effort = retainEffort(requestedEffort, effortFor(row.harness));
      props.onSelect(row.harness, row.model === null ? { kind: "agent-default" } : row.model, effort);
    }
    setOpen(false); setHighlight(null); rootRef.current?.closest("form")?.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')?.focus();
  };
  const toggleFavorite = async (row: PickerRow) => {
    const effort = row.favorite ? row.effort : row.harness === props.selectedHarness && row.model === props.model ? props.effort : null;
    const existing = favorites.find((item) => item.harness === row.harness && item.model === row.model && item.effort === effort);
    try { if (existing) { await favoriteRemove(existing.id); setFavorites((items) => items.filter((item) => item.id !== existing.id)); } else { const added = await favoriteAdd(row.harness, row.model, effort, row.name); setFavorites((items) => [...items.filter((item) => item.id !== added.id), added]); } setError(null); } catch (reason) { setError(String(reason)); }
  };
  const keyDown = (event: React.KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus(); return;
    }
    if (event.key === "ArrowDown" && event.target === searchRef.current) {
      event.preventDefault(); listRef.current?.querySelector<HTMLElement>("[data-picker-item]")?.focus(); return;
    }
    if (event.key === "ArrowLeft" && event.target instanceof HTMLInputElement) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault(); event.stopPropagation();
      if (flyRef.current?.contains(event.target as Node)) {
        setHighlight(null); setPosition(null);
        restoringFocus.current = true; rowRef.current?.focus(); restoringFocus.current = false;
      } else {
        setHighlight(null); setPosition(null);
        (popRef.current?.querySelector<HTMLElement>("nav [data-picker-active=true]") ?? popRef.current?.querySelector<HTMLElement>("nav [data-picker-item]"))?.focus();
      }
      return;
    }
    if (event.key === "ArrowRight" && (event.target as HTMLElement).closest("nav[data-picker-pane]")) {
      event.preventDefault(); event.stopPropagation(); listRef.current?.querySelector<HTMLElement>("[data-picker-item]")?.focus(); return;
    }
    if (event.key === "ArrowRight" && highlight && flyEffort?.kind === "select") { event.preventDefault(); event.stopPropagation(); flyRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const pane = (event.target as HTMLElement).closest<HTMLElement>("[data-picker-pane]"); if (!pane) return;
    const buttons = Array.from(pane.querySelectorAll<HTMLElement>("[data-picker-item]")); if (!buttons.length) return;
    event.preventDefault(); event.stopPropagation();
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    const next = buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1) + buttons.length) % buttons.length];
    next.focus();
    if (pane.tagName === "NAV") next.click();
  };
  const selectedName = selected?.name ?? props.harnesses.find((h) => h.capabilities.harness_id === props.selectedHarness)?.capabilities.display_name;
  const label = selectedName ? `${selectedName} · ${getModelDisplayName(props.model, selected?.catalog?.models ?? [])}${props.effort ? ` · ${props.effort}` : ""}` : "Select harness";
  const status = browsed ? modelPickerState(props.catalogs[browsed.id]) : null;
  const detail = settings.find((item) => item.harnessId === browse);
  return <div className="relative" ref={rootRef} onKeyDown={keyDown}>
    <Button ref={triggerRef} type="button" variant="ghost" size="sm" data-slot="model-selector-trigger" className="h-7 max-w-full gap-1 px-2 text-xs font-normal text-muted-foreground hover:text-foreground" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setBrowse(props.selectedHarness ?? "favorites"); setOpen(!open); }}>{selectedName && props.selectedHarness && <span aria-hidden="true" className="mr-1 inline-flex size-4 items-center justify-center rounded bg-muted text-[10px]">{getHarnessMonogram(props.selectedHarness)}</span>}{label}<ChevronDown className="ml-1 size-3.5" /></Button>
    {open && <div ref={popRef} data-slot="model-selector-content" role="dialog" aria-label="Choose harness, model and effort" className="absolute bottom-full left-0 z-40 mb-2 flex h-[360px] w-[580px] flex-col rounded-xl border bg-popover text-popover-foreground shadow-md">
      <div className="flex min-h-0 flex-1"><nav data-slot="model-selector-harnesses" data-picker-pane aria-label="Harnesses" className="w-[200px] shrink-0 overflow-auto border-r p-2">
        <button data-picker-item data-picker-active={browse === "favorites"} aria-current={browse === "favorites" && !query} type="button" className="h-8 w-full rounded-md px-2 text-left text-xs hover:bg-accent" onClick={() => { setBrowse("favorites"); setQuery(""); setHighlight(null); }}>★ Favorites <span className="float-right">{favorites.length}</span></button>
        {entries.map((entry) => {
          const setting = settings.find((item) => item.harnessId === entry.id);
          const detected = props.harnesses.find((item) => item.capabilities.harness_id === entry.id);
          const exists = setting ? setting.detected : !!detected;
          const runnable = setting ? setting.runnable : !!detected?.runnable;
          const state = !exists ? "not found" : !runnable ? "offline" : entry.catalog?.status === "auth_required" ? "auth needed" : "ready";
          return <button data-picker-item data-picker-active={browse === entry.id} aria-current={browse === entry.id && !query} key={entry.id} type="button" className={`h-8 w-full rounded-md px-2 text-left text-xs hover:bg-accent ${browse === entry.id && !query ? "bg-accent" : ""}`} onClick={() => { setBrowse(entry.id); setQuery(""); setHighlight(null); }}><span aria-label={state} className={`mr-2 inline-block size-1.5 rounded-full ${state === "ready" ? "bg-success" : state === "auth needed" ? "bg-warning" : state === "not found" ? "bg-destructive" : "bg-muted-foreground"}`} />{entry.name}<span className="float-right text-muted-foreground">{query ? groups.find((group) => group.harness.id === entry.id)?.count ?? 0 : state === "ready" ? entry.catalog?.models.length ?? "…" : state}</span></button>;
        })}
      </nav><div className="flex min-w-0 flex-1 flex-col"><Input ref={searchRef} aria-label="Search models" placeholder="Search models across harnesses…" value={query} onChange={(event) => { setQuery(event.target.value); setHighlight(null); }} className="m-2 h-8 w-auto" />
        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap border-b px-4 pb-2 text-xs"><span className="shrink-0">{query ? "Search results" : browsed?.name ?? "Favorites"}</span>{detail?.version && <span className="min-w-0 truncate text-muted-foreground" title={detail.version}>{detail.version.replace(/\s*\([^)]*\)$/, "")}</span>}{browsed?.catalog?.cachedAt && <span className="shrink-0 text-muted-foreground">Updated {new Date(browsed.catalog.cachedAt * 1000).toLocaleTimeString()}</span>}{browsed && !query.trim() && canProbe(browsed.id) && (status?.status === "ready" || status?.status === "unadvertised") && <button type="button" className="ml-auto shrink-0 text-muted-foreground" onClick={() => props.onProbe(browsed.id, true)}>Refresh</button>}</div>
        <div ref={listRef} data-slot="model-selector-list" data-picker-pane role="listbox" aria-label="Models" onScroll={updatePosition} className="min-h-0 flex-1 overflow-y-auto p-2">
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {query.trim() && rows.length === 0 && <p className="p-2 text-xs text-muted-foreground">No models match</p>}
          {!query && browsed && status?.status === "unadvertised" && (!detail || detail.detected && detail.runnable) && <div className="p-2 text-xs text-muted-foreground"><p>Model selection not advertised by this agent</p>{status.note && <p>{status.note}</p>}</div>}
          {!query && browsed && detail && !detail.detected ? <div className="p-2 text-xs">Not found <Button type="button" variant="outline" size="sm" onClick={() => { setOpen(false); props.onSettings(); }}>Set executable path</Button></div> : !query && browsed && detail && !detail.runnable ? <p className="p-2 text-xs">Offline {detail.launchNote}</p> : !query && status && status.status !== "ready" && status.status !== "unadvertised" ? <div className="p-2 text-xs text-muted-foreground"><p>{status.status === "loading" ? "Loading models…" : status.status === "auth_required" ? "Sign in to list models" : "Could not load models"}</p>{status.note && <p>{status.note}</p>}{["auth_required", "timeout", "unavailable", "error"].includes(status.status) && <Button type="button" variant="outline" size="sm" onClick={() => props.onProbe(browse, true)}>Retry</Button>}</div> : rows.map((row, index) => { const effort = effortFor(row.harness); const checked = row.harness === props.selectedHarness && row.model === props.model && (row.favorite ? row.effort === props.effort : true); const existing = favorites.some((item) => item.harness === row.harness && item.model === row.model && item.effort === (row.favorite ? row.effort : checked ? props.effort : null)); const group = entries.find((entry) => entry.id === row.harness); const previous = rows[index - 1]; return <div key={`${row.harness}-${row.model}-${row.favorite?.id ?? "model"}`}>
            {query && (!previous || previous.harness !== row.harness) && <div className="px-2 pt-2 text-[11px] text-muted-foreground">{group?.name}</div>}
            <div role="option" aria-selected={checked} tabIndex={0} data-picker-item onFocus={(event) => setRow(row, event.currentTarget)} onMouseEnter={(event) => setRow(row, event.currentTarget)} onClick={() => choose(row)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); choose(row); } }} className={`flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-xs hover:bg-accent focus:bg-accent ${row.stale ? "text-muted-foreground" : ""}`}>
              <button type="button" aria-label={`${existing ? "Remove" : "Add"} ${row.name} ${existing ? "from" : "to"} favorites`} onClick={(event) => { event.stopPropagation(); void toggleFavorite(row); }}>{existing ? "★" : "☆"}</button><span className="min-w-0 flex-1 truncate">{row.name}</span>{row.stale && <span>not advertised</span>}{row.favorite && row.effort && <span className="rounded border px-1">{row.effort}</span>}{!row.favorite && effort?.kind === "boolean" && <Switch aria-label={`Effort for ${row.name}`} checked={checked && props.effort === "true"} onClick={(event) => event.stopPropagation()} onCheckedChange={(value) => selectEffort(row.harness, row.model, String(value))} />}{!row.favorite && effort?.kind === "select" && <span>›</span>}{checked && <span>✓</span>}
            </div></div>; })}
        </div></div></div><div className="border-t px-4 py-2 text-xs text-muted-foreground"><button type="button" onClick={() => { setOpen(false); props.onSettings(); }}>Harness settings…</button><span className="float-right">↑↓ move · → effort · esc close</span></div>
    </div>}
    {open && highlight && flyEffort?.kind === "select" && position && createPortal(<div ref={flyRef} data-picker-pane role="listbox" aria-label="Effort" style={{ "--fly-x": `${position.left}px`, "--fly-y": `${position.top}px` } as React.CSSProperties} data-slot="model-selector-effort" className="fixed left-(--fly-x) top-(--fly-y) z-[60] w-54 rounded-xl border bg-popover p-1 shadow-md" onKeyDown={keyDown}><span style={{ "--tick-y": `${position.tickY}px` } as React.CSSProperties} className={`absolute top-(--tick-y) h-px w-[9px] bg-ring ${position.flip ? "-right-[9px]" : "-left-[9px]"}`} />{effortChoices(flyEffort).map((option) => <button data-picker-item key={option.id ?? "default"} type="button" className="block w-full rounded p-2 text-left text-xs hover:bg-accent focus:bg-accent" onClick={() => { selectEffort(highlight.harness, highlight.model, option.id); setOpen(false); rootRef.current?.closest("form")?.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')?.focus(); }}><span>{option.name}</span>{option.id === props.effort && <span className="float-right">✓</span>}{option.description && <span className="block text-muted-foreground">{option.description}</span>}</button>)}</div>, document.body)}
  </div>;
}
