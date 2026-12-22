import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../components/ui/context-menu";
import { tabTone, toneClass, TabStatusIcon, type TabStatus } from "../github/tabTone";
import { clearTabDrag, readTabDrag, startTabDrag, useDismissMenu, useTabStripScroll } from "../tabs/useTabStripScroll";
import type { RightPanelAction, RightPanelState, RightPanelTab } from "./tabs";

export interface TabType { type: RightPanelTab["type"]; icon: React.ReactNode; title: (tab: RightPanelTab) => string; singleton?: boolean; render: (tab: RightPanelTab) => React.ReactNode }

/** @adr ADR-0068.D1 @adr ADR-0068.D2 @adr ADR-0061.D3 */
export function TabStrip({ state, dispatch, registry, openType, statuses = {}, onDropFromCenter, shortcutLabel, actions }: { shortcutLabel?: (index: number) => string | null; actions?: React.ReactNode; statuses?: Record<string, TabStatus>; state: RightPanelState; dispatch: (action: RightPanelAction) => void; registry: Record<RightPanelTab["type"], TabType>; openType: (type: RightPanelTab["type"] | "ssh") => void; onDropFromCenter?: (payload: { tabId: string; root: string; path: string }, toIndex?: number) => void }) {
  const [picker, setPicker] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<number | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  const pickerMenuRef = useRef<HTMLDivElement>(null);
  useDismissMenu(overflow, setOverflow, overflowMenuRef);
  useDismissMenu(picker, setPicker, pickerMenuRef);
  const { listRef, canScrollLeft, canScrollRight, onScroll, onWheel, scrollBy } = useTabStripScroll(state.tabs.length);
  useEffect(() => { if (state.activeId) refs.current.get(state.activeId)?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [state.activeId]);
  const move = (from: number, to: number) => { dispatch({ type: "move", from, to }); requestAnimationFrame(() => refs.current.get(state.tabs[from]?.id)?.focus()); };
  return <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2" onKeyDown={(event) => { if (event.metaKey && event.key.toLowerCase() === "w" && state.activeId) { event.preventDefault(); dispatch({ type: "close", id: state.activeId }); } }}>
    {canScrollLeft && <button type="button" aria-label="Scroll tabs left" className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={() => scrollBy(-160)}><ChevronLeft className="size-3.5" /></button>}
    <div ref={listRef} role="tablist" aria-label="Right panel tabs" onScroll={onScroll} onWheel={onWheel} onDragOver={(event) => { const payload = readTabDrag(event); if (payload?.source === "center" && payload.type === "file" && onDropFromCenter) event.preventDefault(); }} onDrop={(event) => { const payload = readTabDrag(event); if (payload?.source === "center" && payload.type === "file" && payload.root && payload.path) { event.preventDefault(); setDrop(null); clearTabDrag(); onDropFromCenter?.({ tabId: payload.tabId, root: payload.root, path: payload.path }); } }} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {state.tabs.map((tab, index) => <ContextMenu key={tab.id}>
        <ContextMenuTrigger asChild>
          <div draggable onDragStart={(event) => { drag.current = index; startTabDrag(event, tab.type === "file" ? { source: "right", index, tabId: tab.id, type: "file", path: tab.params.path } : { source: "right", index, tabId: tab.id, type: tab.type }); }} onDragOver={(event) => { const payload = readTabDrag(event); if (!payload || payload.source === "right" || (payload.source === "center" && payload.type === "file" && onDropFromCenter)) { event.preventDefault(); setDrop(index); } }} onDragLeave={() => setDrop(null)} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const payload = readTabDrag(event); setDrop(null); clearTabDrag(); if (payload?.source === "center" && payload.type === "file" && payload.root && payload.path) { onDropFromCenter?.({ tabId: payload.tabId, root: payload.root, path: payload.path }, index); } else if (drag.current !== null) { move(drag.current, index); } drag.current = null; }} onDragEnd={() => { drag.current = null; clearTabDrag(); setDrop(null); }} data-tone={tab.type === "issue" || tab.type === "pr" ? tabTone(statuses[tab.id]) : undefined} className={`group flex h-7 shrink-0 items-center rounded-md border px-1 text-xs ${drop === index ? "border-primary" : "border-transparent"} ${tintClass(tab, state.activeId === tab.id, statuses)}`}>
            {tab.type === "issue" || tab.type === "pr" ? <TabStatusIcon kind={tab.type} status={statuses[tab.id]} /> : registry[tab.type].icon}<button ref={(node) => { if (node) refs.current.set(tab.id, node); else refs.current.delete(tab.id); }} type="button" role="tab" aria-selected={state.activeId === tab.id} title={[registry[tab.type].title(tab), shortcutLabel?.(index)].filter(Boolean).join(" ")} className={`max-w-36 truncate px-1 ${tab.type === "file" && tab.preview ? "italic" : ""}`} onClick={() => dispatch({ type: "activate", id: tab.id })} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); dispatch({ type: "close", id: tab.id }); } }} onDoubleClick={() => dispatch({ type: "pin", id: tab.id })} onKeyDown={(event) => { if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); move(index, Math.max(0, Math.min(state.tabs.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)))); } }}>{registry[tab.type].title(tab)}</button>
            <button type="button" aria-label={`Close ${registry[tab.type].title(tab)}`} onClick={() => dispatch({ type: "close", id: tab.id })}><X className="size-3" /></button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={() => dispatch({ type: "close", id: tab.id })}>Close</ContextMenuItem>
          <ContextMenuItem disabled={state.tabs.length <= 1} onSelect={() => dispatch({ type: "close-others", id: tab.id })}>Close other tabs</ContextMenuItem>
          <ContextMenuItem disabled={index >= state.tabs.length - 1} onSelect={() => dispatch({ type: "close-right", id: tab.id })}>Close tabs to the right</ContextMenuItem>
          <ContextMenuItem disabled={state.tabs.length === 0} onSelect={() => dispatch({ type: "close-all" })}>Close all tabs</ContextMenuItem>
          {tab.type === "file" && tab.preview && <ContextMenuItem onSelect={() => dispatch({ type: "pin", id: tab.id })}>Keep open</ContextMenuItem>}
        </ContextMenuContent>
      </ContextMenu>)}
    </div>
    {canScrollRight && <button type="button" aria-label="Scroll tabs right" className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={() => scrollBy(160)}><ChevronRight className="size-3.5" /></button>}
    <div ref={pickerMenuRef} className="relative"><button type="button" aria-label="New tab" aria-expanded={picker} className="grid size-6 place-items-center rounded hover:bg-accent" onClick={() => setPicker(!picker)}><Plus className="size-4" /></button>{picker && <div className="absolute left-0 z-50 min-w-40 rounded border bg-popover p-1 shadow-md">{(["github-list", "jira-list", "git", "issue", "pr", "files", "file", "terminal", "ssh", "preview"] as const).map((type) => <button key={type} className="block w-full px-2 py-1 text-left text-xs hover:bg-accent" onClick={() => { openType(type); setPicker(false); }}>{({ "github-list": "GitHub", "jira-list": "Jira", "jira-issue": "Jira issue", git: "Git", issue: "Issue", pr: "Pull request", files: "Files", file: "File", terminal: "Terminal", ssh: "SSH", preview: "Browser" })[type]}</button>)}</div>}</div>
    <div className="flex-1" />
    <div ref={overflowMenuRef} className="relative"><button type="button" aria-label="List tabs" aria-expanded={overflow} onClick={() => setOverflow(!overflow)}><ChevronDown className="size-4" /></button>{overflow && <div className="absolute right-0 z-50 max-h-72 min-w-40 overflow-auto rounded border bg-popover p-1 shadow-md">{state.tabs.map((tab) => <button className={`block w-full truncate px-2 py-1 text-left text-xs hover:bg-accent ${state.activeId === tab.id ? "font-medium" : ""}`} key={tab.id} onClick={() => { dispatch({ type: "activate", id: tab.id }); setOverflow(false); }}>{registry[tab.type].title(tab)}</button>)}</div>}</div>
    {actions}
  </div>;
}

function tintClass(tab: RightPanelTab, active: boolean, statuses: Record<string, TabStatus>): string {
  if (tab.type !== "issue" && tab.type !== "pr") return active ? "bg-accent text-accent-foreground" : "text-muted-foreground";
  return toneClass[tabTone(statuses[tab.id])][active ? "active" : "idle"];
}
