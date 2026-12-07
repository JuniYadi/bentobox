import * as React from "react";
import { cn } from "@/lib/utils";
import { Maximize2, Minimize2, RefreshCw } from "lucide-react";
import { CodeBlock, CodeBlockContent, CodeBlockLine } from "@/components/ui/code-block";
import { FileTree } from "@/components/ui/file-tree";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { listSessionWorktrees } from "../workspace/api";
import { listDir, readFilePreview, type DirListing, type FilePreview } from "./api";

/** @adr ADR-0060.D1 */
export interface FilesPanelProps {
  projectPath?: string;
  sessionId?: number | null;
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

function PreviewCode({ content, name }: { content: string; name: string }) {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "text";
  const lines = useHighlightedCode(content, extension);
  return (
    <CodeBlock size="sm" className="rounded-md">
      <CodeBlockContent lineNumbers className="py-1.5 text-xs">
        {lines.map((line, index) => <CodeBlockLine key={index}>{line || " "}</CodeBlockLine>)}
      </CodeBlockContent>
    </CodeBlock>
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
 */
export function FilesPanel({ projectPath, sessionId = null, active = true, onUseAsPrompt, promptDisabled }: FilesPanelProps) {
  const [root, setRoot] = React.useState<string | null>(projectPath ?? null);
  const storageKey = `bentobox:files:${projectPath ?? ""}:${sessionId ?? "none"}`;
  const [expanded, setExpanded] = React.useState<Set<string>>(() => readSet(`${storageKey}:expanded`));
  const [showIgnored, setShowIgnored] = React.useState(() => readFlag(SHOW_IGNORED_KEY, true));
  const [refreshing, setRefreshing] = React.useState(false);
  const [listings, setListings] = React.useState<Record<string, DirListing | undefined>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<{ path: string; value?: FilePreview; error?: string } | null>(null);
  const [expandedPreview, setExpandedPreview] = React.useState(false);
  const generation = React.useRef(0);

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
    setListings({});
    setSelected(null);
    setPreview(null);
    const saved = readSet(`${storageKey}:expanded`);
    setExpanded(saved);
    void load(["", ...saved]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load already depends on root and showIgnored.
  }, [load, storageKey]);

  const wasActive = React.useRef(active);
  React.useEffect(() => {
    if (active && !wasActive.current) void load(["", ...expanded]);
    wasActive.current = active;
  }, [active, expanded, load]);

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
    readFilePreview(root, path)
      .then((value) => setPreview((current) => current?.path === path ? { path, value } : current))
      .catch((e) => setPreview((current) => current?.path === path ? { path, error: errorText(e) } : current));
  };

  const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => {}); };
  const rowActions = (path: string, kind: "dir" | "file" | "link") => [
    ...(onUseAsPrompt ? [{ label: "Add to chat context", disabled: promptDisabled, onSelect: () => onUseAsPrompt(kind === "dir" ? `@${path}/ ` : `@${path} `) }] : []),
    { label: "Copy path", onSelect: () => copy(root ? `${root.replace(/\/$/, "")}/${path}` : path) },
    { label: "Copy relative path", onSelect: () => copy(path) },
  ];

  if (!projectPath) return <div className="p-4 text-xs text-muted-foreground">Open a project to browse its files.</div>;

  const entries = Object.fromEntries(Object.entries(listings).map(([path, listing]) => [path, listing?.entries]));
  const name = preview ? preview.path.slice(preview.path.lastIndexOf("/") + 1) : "";
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-feature="FILES-PANEL">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2 text-xs">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <input type="checkbox" checked={showIgnored} onChange={(event) => { setShowIgnored(event.target.checked); try { localStorage.setItem(SHOW_IGNORED_KEY, String(event.target.checked)); } catch { /* Preference is a convenience only. */ } }} />
          <span className="truncate">Show ignored</span>
        </label>
        <button type="button" aria-label="Refresh files" title="Refresh files" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" disabled={refreshing} aria-busy={refreshing} onClick={() => { setRefreshing(true); const started = Date.now(); void load(["", ...expanded]).finally(() => setTimeout(() => setRefreshing(false), Math.max(0, 400 - (Date.now() - started)))); }}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
        </button>
      </div>
      <div className={cn("min-h-0 flex-1 overflow-auto p-1", preview && expandedPreview && "hidden")}>
        {error ? <p role="alert" className="p-2 text-xs text-destructive">{error}</p> : null}
        {!error && listings[""] && listings[""]!.entries.length === 0 ? <p className="p-2 text-xs text-muted-foreground">This folder is empty.</p> : null}
        <FileTree entries={entries} expanded={expanded} selected={selected} onToggle={toggle} onSelect={select} rowActions={rowActions} />
        {Object.entries(listings).filter(([, listing]) => listing && listing.hiddenCount > 0).map(([path, listing]) => (
          <p key={path} className="px-2 py-1 text-xs text-muted-foreground">{listing!.hiddenCount} more not shown{path ? ` in ${path}` : ""}</p>
        ))}
      </div>
      {preview ? (
        <section aria-label="File preview" className={cn("flex min-h-24 flex-col border-t", expandedPreview ? "min-h-0 flex-1" : "h-[60%] shrink-0")}>
          <div className="flex h-8 shrink-0 items-center gap-2 px-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium" title={preview.path}>{name}</span>
            {preview.value ? <span className="shrink-0 text-muted-foreground">{formatSize(preview.value.size)}</span> : null}
            <button type="button" aria-label={expandedPreview ? "Collapse preview" : "Expand preview"} title={expandedPreview ? "Collapse preview" : "Expand preview"} aria-pressed={expandedPreview} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={() => setExpandedPreview((value) => !value)}>
              {expandedPreview ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
            {onUseAsPrompt ? <button type="button" disabled={promptDisabled} className="shrink-0 rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50" onClick={() => onUseAsPrompt(`@${preview.path}`)}>Use as prompt reference</button> : null}
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
            {preview.error ? <p role="alert" className="text-xs text-destructive">{preview.error}</p> : null}
            {!preview.error && !preview.value ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
            {preview.value?.binary ? <p className="text-xs text-muted-foreground">Binary file, {formatSize(preview.value.size)}. No preview.</p> : null}
            {preview.value && !preview.value.binary ? <>
              <PreviewCode content={preview.value.content} name={name} />
              {preview.value.truncated ? <p className="mt-1 text-xs text-muted-foreground">Preview truncated at 256 KiB.</p> : null}
            </> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
