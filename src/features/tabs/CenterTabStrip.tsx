import * as React from "react";
import { ChevronDown, ChevronLeft, ChevronRight, File, MessageSquare, Plus, X } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../components/ui/context-menu";
import type { SessionGlyph } from "../project/api";
import type { CenterTab, CenterTabsState } from "./tabs";
import { clearTabDrag, readTabDrag, startTabDrag, useDismissMenu, useTabStripScroll } from "./useTabStripScroll";

export interface CenterTabInfo { title: string; glyph?: SessionGlyph }

/** Tooltip on a file tab with edits that are not saved to disk yet. @adr ADR-0076.D3 */
const unsavedHint = "Unsaved changes. Press Cmd/Ctrl+S to save.";
const glyphLabel: Partial<Record<SessionGlyph, string>> = { running: "Running", "needs-approval": "Needs approval", failed: "Failed" };
const glyphColor: Partial<Record<SessionGlyph, string>> = { running: "bg-success animate-pulse", "needs-approval": "bg-warning", failed: "bg-danger" };

/**
 * The center pane's tab strip: open chat sessions and file tabs.
 * Cmd/Ctrl+1..9 select a tab, Ctrl+Tab cycles, Cmd/Ctrl+W closes the active tab, middle-click closes.
 * @adr ADR-0076.D1
 * @adr ADR-0076.D5
 * @adr ADR-0076.D6
 * @adr ADR-0076.D8
 */
export function CenterTabStrip({ state, info, dirty, onSelect, onClose, onCloseOthers, onCloseRight, onCloseAll, onMove, onDropFromRight, projects = [], creatingSession = false, onNewSession, draft = null, shortcutsEnabled = true }: {
  state: CenterTabsState;
  info: (tab: CenterTab) => CenterTabInfo;
  dirty: ReadonlySet<string>;
  onSelect: (tab: CenterTab) => void;
  onClose: (tab: CenterTab) => void;
  onCloseOthers?: (tab: CenterTab) => void;
  onCloseRight?: (tab: CenterTab) => void;
  onCloseAll?: () => void;
  onMove?: (from: number, to: number) => void;
  onDropFromRight?: (payload: { tabId: string; path: string }, toIndex?: number) => void;
  /** Projects a new session can start in; the + button is shown when there is at least one. @adr ADR-0076.D6 */
  projects?: ReadonlyArray<{ id: number; name: string }>;
  creatingSession?: boolean;
  onNewSession?: (projectId: number) => void;
  /** An unsaved draft is open: it shows as an active tab so it is never invisible. Closing it discards the draft. @adr ADR-0076.D8 */
  draft?: { projectName: string; onClose: () => void } | null;
  shortcutsEnabled?: boolean;
}) {
  const [overflow, setOverflow] = React.useState(false);
  const [projectMenu, setProjectMenu] = React.useState(false);
  const [drop, setDrop] = React.useState<number | null>(null);
  const projectMenuRef = React.useRef<HTMLDivElement>(null);
  const overflowMenuRef = React.useRef<HTMLDivElement>(null);
  useDismissMenu(projectMenu, setProjectMenu, projectMenuRef);
  useDismissMenu(overflow, setOverflow, overflowMenuRef);
  const { listRef, canScrollLeft, canScrollRight, onScroll, onWheel, scrollBy } = useTabStripScroll(state.tabs.length + (draft ? 1 : 0));
  const refs = React.useRef(new Map<string, HTMLElement>());
  const latest = React.useRef({ state, onSelect, onClose });
  latest.current = { state, onSelect, onClose };

  React.useEffect(() => {
    if (!shortcutsEnabled) return;
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const { state: current, onSelect: select, onClose: close } = latest.current;
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
      const digit = /^Digit([1-9])$/.exec(event.code);
      if (mod && !event.altKey && !event.shiftKey && digit) {
        const tab = digit[1] === "9" ? current.tabs[current.tabs.length - 1] : current.tabs[Number(digit[1]) - 1];
        if (tab) { event.preventDefault(); select(tab); }
      } else if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab" && current.tabs.length > 1) {
        event.preventDefault();
        const index = current.tabs.findIndex((tab) => tab.id === current.activeId);
        select(current.tabs[(index + (event.shiftKey ? -1 : 1) + current.tabs.length) % current.tabs.length]);
      } else if (mod && !event.altKey && !event.shiftKey && event.code === "KeyW") {
        const tab = current.tabs.find((candidate) => candidate.id === current.activeId);
        if (tab) { event.preventDefault(); close(tab); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [shortcutsEnabled]);

  React.useEffect(() => { if (state.activeId) refs.current.get(state.activeId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [state.activeId]);

  const canCreate = projects.length > 0 && onNewSession !== undefined;
  if (state.tabs.length === 0 && !canCreate && !draft) return null;
  return <div data-region="center-tabs" className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
    {canScrollLeft && <button type="button" aria-label="Scroll tabs left" className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={() => scrollBy(-160)}><ChevronLeft className="size-3.5" /></button>}
    <div ref={listRef} role="tablist" aria-label="Open tabs" onScroll={onScroll} onWheel={onWheel} onDragOver={(event) => { const payload = readTabDrag(event); if (payload?.source === "right" && payload.type === "file" && onDropFromRight) event.preventDefault(); }} onDrop={(event) => { const payload = readTabDrag(event); if (payload?.source === "right" && payload.type === "file" && payload.path) { event.preventDefault(); setDrop(null); clearTabDrag(); onDropFromRight?.({ tabId: payload.tabId, path: payload.path }); } }} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {state.tabs.map((tab, index) => {
        const { title, glyph } = info(tab);
        const active = state.activeId === tab.id;
        const label = glyph ? glyphLabel[glyph] : undefined;
        const unsaved = dirty.has(tab.id);
        const tone = unsaved ? (active ? "border-warning bg-warning/25 text-foreground" : "border-warning/60 bg-warning/15 text-foreground") : active ? "border-border bg-accent text-accent-foreground" : "border-transparent text-muted-foreground hover:bg-accent/50";
        return <ContextMenu key={tab.id}>
          <ContextMenuTrigger asChild>
            <div ref={(node) => { if (node) refs.current.set(tab.id, node); else refs.current.delete(tab.id); }} draggable onDragStart={(event) => startTabDrag(event, tab.type === "file" ? { source: "center", index, tabId: tab.id, type: "file", root: tab.root, path: tab.path } : { source: "center", index, tabId: tab.id, type: "session" })} onDragOver={(event) => { const payload = readTabDrag(event); if (!payload) return; if (payload.source === "center" || (payload.source === "right" && payload.type === "file" && onDropFromRight)) { event.preventDefault(); setDrop(index); } }} onDragLeave={() => setDrop(null)} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const payload = readTabDrag(event); setDrop(null); clearTabDrag(); if (!payload) return; if (payload.source === "center") onMove?.(payload.index, index); else if (payload.source === "right" && payload.type === "file" && payload.path) onDropFromRight?.({ tabId: payload.tabId, path: payload.path }, index); }} onDragEnd={() => { clearTabDrag(); setDrop(null); }} data-unsaved={unsaved ? "true" : undefined} title={unsaved ? unsavedHint : undefined} className={`group flex h-7 max-w-36 shrink-0 items-center rounded-md border px-1 text-xs ${drop === index ? "border-primary" : tone}`}>
              {tab.type === "file" ? <File aria-hidden="true" className="size-3 shrink-0" /> : <MessageSquare aria-hidden="true" className="size-3 shrink-0" />}
              <button type="button" role="tab" aria-selected={active} title={unsaved ? unsavedHint : tab.type === "file" ? tab.path : title} className="min-w-0 flex-1 truncate px-1 text-left" onClick={() => onSelect(tab)} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); onClose(tab); } }} onKeyDown={(event) => { if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); onMove?.(index, Math.max(0, Math.min(state.tabs.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)))); } }}>{title}</button>
              {label && glyph && <span role="img" aria-label={label} title={label} className={`mr-0.5 size-1.5 shrink-0 rounded-full ${glyphColor[glyph]}`} />}
              {unsaved && <span className="sr-only">Unsaved changes</span>}
              <button type="button" aria-label={`Close ${title}`} className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100" onClick={() => onClose(tab)}><X className="size-3" /></button>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => onClose(tab)}>Close</ContextMenuItem>
            <ContextMenuItem disabled={state.tabs.length <= 1} onSelect={() => onCloseOthers?.(tab)}>Close other tabs</ContextMenuItem>
            <ContextMenuItem disabled={index >= state.tabs.length - 1} onSelect={() => onCloseRight?.(tab)}>Close tabs to the right</ContextMenuItem>
            <ContextMenuItem disabled={state.tabs.length === 0} onSelect={() => onCloseAll?.()}>Close all tabs</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>;
      })}
      {draft && <div data-draft-tab="true" className="group flex h-7 max-w-36 shrink-0 items-center rounded-md border border-border bg-accent px-1 text-xs text-accent-foreground">
        <MessageSquare aria-hidden="true" className="size-3 shrink-0" />
        <button type="button" role="tab" aria-selected="true" title={`New session in ${draft.projectName}`} className="min-w-0 flex-1 truncate px-1 text-left italic">New session</button>
        <button type="button" aria-label="Discard new session" className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100" onClick={draft.onClose}><X className="size-3" /></button>
      </div>}
    </div>
    {canScrollRight && <button type="button" aria-label="Scroll tabs right" className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={() => scrollBy(160)}><ChevronRight className="size-3.5" /></button>}
    {canCreate && <div ref={projectMenuRef} className="relative">
      <button type="button" aria-label="New session" aria-haspopup="menu" aria-expanded={projectMenu} disabled={creatingSession} className="grid size-6 place-items-center rounded hover:bg-accent disabled:opacity-50" onClick={() => setProjectMenu(!projectMenu)}><Plus aria-hidden="true" className="size-4" /><span className="sr-only">New session</span></button>
      {projectMenu && <div role="menu" aria-label="Start a session in" className="absolute left-0 top-full z-50 mt-1 max-h-72 min-w-48 overflow-auto rounded border bg-popover p-1 shadow-md">
        <p className="px-2 py-1 text-[11px] text-muted-foreground">Start a session in</p>
        {projects.map((project) => <button key={project.id} role="menuitem" type="button" className="block w-full truncate px-2 py-1.5 text-left text-xs hover:bg-accent" onClick={() => { setProjectMenu(false); onNewSession(project.id); }}>{project.name}</button>)}
      </div>}
    </div>}
    <div className="flex-1" />
    {state.tabs.length > 0 && <div ref={overflowMenuRef} className="relative">
      <button type="button" aria-label="List open tabs" aria-expanded={overflow} onClick={() => setOverflow(!overflow)}><ChevronDown className="size-4" /></button>
      {overflow && <div role="menu" className="absolute right-0 z-50 max-h-72 min-w-48 overflow-auto rounded border bg-popover p-1 shadow-md">
        {state.tabs.map((tab) => <button key={tab.id} role="menuitem" type="button" className={`block w-full truncate px-2 py-1 text-left text-xs hover:bg-accent ${state.activeId === tab.id ? "font-medium" : ""}`} onClick={() => { onSelect(tab); setOverflow(false); }}>{info(tab).title}</button>)}
      </div>}
    </div>}
  </div>;
}
