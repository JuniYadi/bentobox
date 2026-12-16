import * as React from "react";
import { cn } from "@/lib/utils";
import { Maximize2, Minimize2, RefreshCw } from "lucide-react";
import { CodeBlock, CodeBlockContent, CodeBlockLine } from "@/components/ui/code-block";
import { FileTree } from "@/components/ui/file-tree";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { listSessionWorktrees } from "../workspace/api";
import { listDir, readFilePreview, type DirListing, type FilePreview } from "./api";
import { useFileWrap } from "./useFileWrap";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import { Markdown } from "@/components/markdown/Markdown";
import { routeFileLink } from "./links";

/** @adr ADR-0060.D1 */
export interface FilesPanelProps {
  projectPath?: string;
  sessionId?: number | null;
  events?: DbEvent[] | null;
  turnRunning?: boolean;
  /** Set by an editor hosting this preview while it has unsaved changes. */
  previewHasUnsavedChanges?: boolean;
  filePath?: string;
  onOpenFile?: (path: string, pin: boolean) => void;
  onCloseFile?: () => void;
  /** True while the Files tab is the visible one; a false to true change refreshes the tree. */
  active?: boolean;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled?: boolean;
}

function errorText(error: unknown) { return error instanceof Error ? error.message : String(error); }
function readSet(key: string): Set<string> {
  try { const value = JSON.parse(localStorage.getItem(key) ?? "[]"); return new Set(Array.isArray(value) ? value.filter((v) => typeof v === "string") : []); } catch { return new Set(); }
}
function saveSet(key: string, value: Set<string>) { try { localStorage.setItem(key, JSON.stringify([...value])); } catch { /* Expansion is a convenience only. */ } }
const SHOW_IGNORED_KEY = "bentobox:files:showIgnored";
function readFlag(key: string, fallback: boolean) {
  try { const raw = localStorage.getItem(key); return raw === null ? fallback : raw === "true"; } catch { return fallback; }
}
function formatSize(bytes: number) { return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`; }

function PreviewCode({ content, name, wrap }: { content: string; name: string; wrap: boolean }) {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "text";
  const { lines, notice } = useHighlightedCode(content, extension);
  return (
    <>
    {notice && <p className="text-xs text-muted-foreground" role="status">{notice}</p>}
    <CodeBlock size="sm" className="rounded-md">
      <CodeBlockContent lineNumbers wrap={wrap} className={wrap ? "py-1.5 text-xs [&_code]:max-w-[80ch]" : "py-1.5 text-xs"}>
        {lines.map((line, index) => <CodeBlockLine key={index}>{line || " "}</CodeBlockLine>)}
      </CodeBlockContent>
    </CodeBlock>
    </>
  );
}

/**
 * The Files tab: a lazy, read-only File Tree of the session's working directory with a file preview.
 * Folders load when opened; nothing walks the whole repository.
 *
 * @adr ADR-0060.D1
 * @adr ADR-0064.D2
 * @adr ADR-0067.D1
 * @adr ADR-0067.D2
 * @adr ADR-0067.D4
 * @adr ADR-0067.D5
 * @adr ADR-0068.D6
 * @adr ADR-0068.D7
 */
export function FilesPanel({ projectPath, sessionId = null, events, turnRunning = false, previewHasUnsavedChanges = false, filePath, onOpenFile, onCloseFile, active = true, onUseAsPrompt, promptDisabled }: FilesPanelProps) {
  const [root, setRoot] = React.useState<string | null>(projectPath ?? null);
  const storageKey = `bentobox:files:${projectPath ?? ""}:${sessionId ?? "none"}`;
  const [expanded, setExpanded] = React.useState<Set<string>>(() => readSet(`${storageKey}:expanded`));
  const [showIgnored, setShowIgnored] = React.useState(() => readFlag(SHOW_IGNORED_KEY, true));
  const [refreshing, setRefreshing] = React.useState(false);
  const [listings, setListings] = React.useState<Record<string, DirListing | undefined>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<{ path: string; value?: FilePreview; error?: string } | null>(null);
  const [pendingPreview, setPendingPreview] = React.useState<{ path: string; value?: FilePreview; error?: string } | null>(null);
  const previewRef = React.useRef(preview);
  previewRef.current = preview;
  const unsavedRef = React.useRef(previewHasUnsavedChanges);
  unsavedRef.current = previewHasUnsavedChanges;
  const [expandedPreview, setExpandedPreview] = React.useState(false);
  const markdownKey = `bentobox:files:mode:${projectPath ?? ""}:${filePath ?? ""}`;
  const [rawMarkdown, setRawMarkdown] = React.useState(() => readFlag(markdownKey, false));
  const [previewRefreshing, setPreviewRefreshing] = React.useState(false);
  const fileWrap = useFileWrap();
  const generation = React.useRef(0);
  const previewRequest = React.useRef(0);
  const folderUpdated = React.useRef(new Map<string, number>());
  const previewUpdated = React.useRef(0);

  // D3: with worktree isolation the session works in its own worktree, so the tree shows that one.
  React.useEffect(() => {
    let cancelled = false;
    setRoot(projectPath ?? null);
    if (!projectPath || sessionId === null) return;
    listSessionWorktrees(projectPath, sessionId)
      .then((owned) => { if (!cancelled && owned[0]?.path) setRoot(owned[0].path); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [projectPath, sessionId]);

  const load = React.useCallback(async (paths: string[]) => {
    if (!root) return;
    const mine = generation.current;
    const results = await Promise.all(paths.map(async (path) => {
      try { return [path, await listDir(root, path, showIgnored), null] as const; } catch (e) { return [path, undefined, errorText(e)] as const; }
    }));
    if (mine !== generation.current) return;
    for (const [path, listing] of results) if (listing) folderUpdated.current.set(path, Date.now());
    setListings((current) => {
      const next = { ...current };
      for (const [path, listing] of results) if (listing) next[path] = listing; else if (path !== "") delete next[path];
      return next;
    });
    setError(results.find(([path, , failure]) => path === "" && failure)?.[2] ?? null);
  }, [root, showIgnored]);

  // A new root, session or ignore toggle starts from the persisted expansion.
  React.useEffect(() => {
    generation.current += 1;
    previewRequest.current += 1;
    folderUpdated.current.clear();
    previewUpdated.current = 0;
    setListings({});
    setSelected(null);
    setPreview(null);
    setPendingPreview(null);
    const saved = readSet(`${storageKey}:expanded`);
    setExpanded(saved);
    if (!filePath) void load(["", ...saved]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load already depends on root and showIgnored.
  }, [load, storageKey]);

  /** @adr ADR-0068.D7 */
  const reloadPreview = React.useCallback(async (path: string) => {
    if (!root) return;
    const request = ++previewRequest.current;
    const mine = generation.current;
    setPreviewRefreshing(true);
    try {
      const value = await readFilePreview(root, path);
      if (request !== previewRequest.current || mine !== generation.current) return;
      previewUpdated.current = Date.now();
      const current = previewRef.current;
      if (current?.path === path && current.value && unsavedRef.current && JSON.stringify(current.value) !== JSON.stringify(value)) { setPendingPreview({ path, value }); return; }
      setPendingPreview(null);
      setPreview((current) => current?.path !== path ? current : current.value && JSON.stringify(current.value) === JSON.stringify(value) && !current.error ? current : { path, value });
    } catch (error) {
      if (request !== previewRequest.current || mine !== generation.current) return;
      const message = errorText(error);
      const next = { path, error: /no such file|not found|os error 2/i.test(message) ? "File no longer exists" : message };
      if (previewRef.current?.path === path && previewRef.current.value && unsavedRef.current) setPendingPreview(next);
      else setPreview((current) => current?.path === path ? next : current);
    } finally { if (request === previewRequest.current && mine === generation.current) setPreviewRefreshing(false); }
  }, [root]);

  const revalidate = React.useCallback((force: boolean) => {
    const stale = (time: number | undefined) => force || time === undefined || Date.now() - time >= 60_000;
    const paths = filePath ? [] : ["", ...expanded].filter((path) => stale(folderUpdated.current.get(path)));
    if (paths.length) void load(paths);
    if (preview && stale(previewUpdated.current)) void reloadPreview(preview.path);
  }, [expanded, filePath, load, preview, reloadPreview]);

  const wasActive = React.useRef(active);
  React.useEffect(() => {
    if (active && !wasActive.current) revalidate(false);
    wasActive.current = active;
  }, [active, revalidate]);
  React.useEffect(() => {
    if (!active) return;
    const focus = () => revalidate(false);
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [active, revalidate]);

  const previousTurn = React.useRef({ sessionId, running: turnRunning });
  React.useEffect(() => {
    if (previousTurn.current.sessionId === sessionId && previousTurn.current.running && !turnRunning) revalidate(true);
    previousTurn.current = { sessionId, running: turnRunning };
  }, [sessionId, turnRunning, revalidate]);

  const eventCursor = React.useRef<{ sessionId: number | null; last: number } | null>(null);
  const changedPaths = React.useRef(new Set<string>());
  const changeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    if (!events) return;
    if (!eventCursor.current || eventCursor.current.sessionId !== sessionId) {
      eventCursor.current = { sessionId, last: Math.max(0, ...events.map((event) => event.id)) };
      changedPaths.current.clear();
      if (changeTimer.current) clearTimeout(changeTimer.current);
      return;
    }
    const cursor = eventCursor.current;
    for (const event of events) {
      if (event.id <= cursor.last || event.kind !== "file_changed" || !event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) continue;
      const raw = event.payload.path;
      if (typeof raw !== "string" || !raw) continue;
      const path = raw.startsWith("/") ? (root && raw.startsWith(`${root.replace(/\/$/, "")}/`) ? raw.slice(root.replace(/\/$/, "").length + 1) : "") : raw.replace(/^\.\//, "");
      if (path) changedPaths.current.add(path);
    }
    cursor.last = Math.max(cursor.last, ...events.map((event) => event.id));
    if (!changedPaths.current.size) return;
    if (changeTimer.current) clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => {
      const paths = [...changedPaths.current]; changedPaths.current.clear(); changeTimer.current = null;
      const folders = [...new Set(paths.map((path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""))];
      if (!filePath) void load(folders);
      if (preview && paths.includes(preview.path)) void reloadPreview(preview.path);
    }, 500);
  }, [events, sessionId, root, filePath, load, preview, reloadPreview]);
  React.useEffect(() => () => { if (changeTimer.current) clearTimeout(changeTimer.current); }, []);

  const toggle = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path); else { next.add(path); if (!listings[path]) void load([path]); }
    setExpanded(next);
    saveSet(`${storageKey}:expanded`, next);
  };

  const select = (path: string) => {
    setSelected(path);
    if (!root) return;
    setPreview({ path });
    setPendingPreview(null);
    previewUpdated.current = 0;
    void reloadPreview(path);
  };

  React.useEffect(() => {
    if (filePath && root) { setPreview({ path: filePath }); previewUpdated.current = 0; void reloadPreview(filePath); }
  }, [filePath, root, reloadPreview, storageKey]);

  React.useEffect(() => {
    if (!filePath) return;
    const refresh = (event: Event) => { if ((event as CustomEvent<string>).detail === projectPath) void reloadPreview(filePath); };
    window.addEventListener("bentobox-refresh-file-previews", refresh);
    return () => window.removeEventListener("bentobox-refresh-file-previews", refresh);
  }, [filePath, projectPath, reloadPreview]);

  const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => {}); };
  const rowActions = (path: string, kind: "dir" | "file" | "link") => [
    ...(onUseAsPrompt ? [{ label: "Add to chat context", disabled: promptDisabled, onSelect: () => onUseAsPrompt(kind === "dir" ? `@${path}/ ` : `@${path} `) }] : []),
    { label: "Copy path", onSelect: () => copy(root ? `${root.replace(/\/$/, "")}/${path}` : path) },
    { label: "Copy relative path", onSelect: () => copy(path) },
  ];

  if (!projectPath) return <div className="p-4 text-xs text-muted-foreground">Open a project to browse its files.</div>;

  const entries = Object.fromEntries(Object.entries(listings).map(([path, listing]) => [path, listing?.entries]));
  const name = preview ? preview.path.slice(preview.path.lastIndexOf("/") + 1) : "";
  const markdown = !!filePath && /\.(md|markdown|mdx)$/i.test(filePath);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-feature="FILES-PANEL">
      {!filePath && <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2 text-xs">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <input type="checkbox" checked={showIgnored} onChange={(event) => { setShowIgnored(event.target.checked); try { localStorage.setItem(SHOW_IGNORED_KEY, String(event.target.checked)); } catch { /* Preference is a convenience only. */ } }} />
          <span className="truncate">Show ignored</span>
        </label>
        <button type="button" aria-label="Refresh files" title="Refresh files" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" disabled={refreshing} aria-busy={refreshing} onClick={() => { setRefreshing(true); const started = Date.now(); if (preview) void reloadPreview(preview.path); window.dispatchEvent(new CustomEvent("bentobox-refresh-file-previews", { detail: projectPath })); void load(["", ...expanded]).finally(() => setTimeout(() => setRefreshing(false), Math.max(0, 400 - (Date.now() - started)))); }}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
        </button>
      </div>}
      {!filePath && <div className={cn("min-h-0 flex-1 overflow-auto p-1", preview && expandedPreview && "hidden")}>
        {error ? <p role="alert" className="p-2 text-xs text-destructive">{error}</p> : null}
        {!error && listings[""] && listings[""]!.entries.length === 0 ? <p className="p-2 text-xs text-muted-foreground">This folder is empty.</p> : null}
        <FileTree entries={entries} expanded={expanded} selected={selected} onToggle={toggle} onSelect={(path) => onOpenFile ? onOpenFile(path, false) : select(path)} onOpen={onOpenFile ? (path) => onOpenFile(path, true) : undefined} rowActions={rowActions} />
        {Object.entries(listings).filter(([, listing]) => listing && listing.hiddenCount > 0).map(([path, listing]) => (
          <p key={path} className="px-2 py-1 text-xs text-muted-foreground">{listing!.hiddenCount} more not shown{path ? ` in ${path}` : ""}</p>
        ))}
      </div>}
      {preview ? (
        <section aria-label="File preview" onKeyDown={(event) => { if (event.metaKey && event.key.toLowerCase() === "r") { event.preventDefault(); void reloadPreview(preview.path); } }} className={cn("flex min-h-24 flex-col border-t", filePath || expandedPreview ? "min-h-0 flex-1" : "h-[60%] shrink-0")}>
          <div className="flex h-8 shrink-0 items-center gap-2 px-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium" title={preview.path}>{name}</span>
            {preview.value ? <span className="shrink-0 text-muted-foreground">{formatSize(preview.value.size)}</span> : null}
            <button type="button" aria-label="Refresh preview" title="Refresh preview" disabled={previewRefreshing} aria-busy={previewRefreshing} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={() => void reloadPreview(preview.path)}><RefreshCw className={cn("size-3.5", previewRefreshing && "animate-spin")} /></button>
            <button type="button" aria-label={expandedPreview ? "Collapse preview" : "Expand preview"} title={expandedPreview ? "Collapse preview" : "Expand preview"} aria-pressed={expandedPreview} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={() => setExpandedPreview((value) => !value)}>
              {expandedPreview ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
            {onUseAsPrompt ? <button type="button" disabled={promptDisabled} className="shrink-0 rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50" onClick={() => onUseAsPrompt(`@${preview.path}`)}>Use as prompt reference</button> : null}
          </div>
          {pendingPreview && <div className="border-b px-2 py-1 text-xs text-muted-foreground">File changed on disk · <button type="button" className="underline" onClick={() => { setPreview(pendingPreview); setPendingPreview(null); }}>Reload</button></div>}
          <div className="relative min-h-0 flex-1">
          {markdown && <button type="button" aria-label={rawMarkdown ? "Show preview" : "Show raw"} title={rawMarkdown ? "Show preview" : "Show raw"} aria-pressed={rawMarkdown} className="absolute right-3 top-1 z-10 rounded-md border bg-background px-2 py-1 text-xs" onClick={() => setRawMarkdown((current) => { const next = !current; try { localStorage.setItem(markdownKey, String(next)); } catch {} return next; })}>{rawMarkdown ? "Preview" : "Raw"}</button>}
          <div className="h-full overflow-auto px-2 pb-2">
            {preview.error ? <p role="alert" className="text-xs text-destructive">{preview.error} {preview.error === "File no longer exists" ? <button type="button" onClick={() => { if (onCloseFile) onCloseFile(); else { setPreview(null); setSelected(null); } }}>Close</button> : null}</p> : null}
            {!preview.error && !preview.value ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
            {preview.value?.binary ? <p className="text-xs text-muted-foreground">Binary file, {formatSize(preview.value.size)}. No preview.</p> : null}
            {preview.value && !preview.value.binary ? <>
              {markdown && !rawMarkdown ? <Markdown source={preview.value.content} onOpenLink={(href) => {
                if (/^(?:[a-z]+:|\/|#)/i.test(href)) return false;
                const parts = preview.path.split("/").slice(0, -1);
                for (const part of href.split(/[?#]/)[0].split("/")) { if (!part || part === ".") continue; if (part === "..") { if (!parts.length) return true; parts.pop(); } else parts.push(part); }
                return routeFileLink(parts.join("/"));
              }} /> : <PreviewCode content={preview.value.content} name={name} wrap={fileWrap} />}
              {preview.value.truncated ? <p className="mt-1 text-xs text-muted-foreground">Preview truncated at 256 KiB.</p> : null}
            </> : null}
          </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
