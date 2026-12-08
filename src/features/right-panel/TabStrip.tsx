import { useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { tabTone, toneClass, TabStatusIcon, type TabStatus } from "../github/tabTone";
import type { RightPanelAction, RightPanelState, RightPanelTab } from "./tabs";

export interface TabType { type: RightPanelTab["type"]; icon: React.ReactNode; title: (tab: RightPanelTab) => string; singleton?: boolean; render: (tab: RightPanelTab) => React.ReactNode }

/** @adr ADR-0068.D1 @adr ADR-0068.D2 */
export function TabStrip({ state, dispatch, registry, openType, statuses = {} }: { statuses?: Record<string, TabStatus>; state: RightPanelState; dispatch: (action: RightPanelAction) => void; registry: Record<RightPanelTab["type"], TabType>; openType: (type: RightPanelTab["type"] | "ssh") => void }) {
  const [picker, setPicker] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<number | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const move = (from: number, to: number) => { dispatch({ type: "move", from, to }); requestAnimationFrame(() => refs.current.get(state.tabs[from]?.id)?.focus()); };
  return <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2" onKeyDown={(event) => { if (event.metaKey && event.key.toLowerCase() === "w" && state.activeId) { event.preventDefault(); dispatch({ type: "close", id: state.activeId }); } }}>
    <div role="tablist" aria-label="Right panel tabs" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      {state.tabs.map((tab, index) => <div key={tab.id} draggable onDragStart={() => { drag.current = index; }} onDragOver={(event) => { event.preventDefault(); setDrop(index); }} onDragLeave={() => setDrop(null)} onDrop={(event) => { event.preventDefault(); if (drag.current !== null) move(drag.current, index); drag.current = null; setDrop(null); }} onDragEnd={() => { drag.current = null; setDrop(null); }} data-tone={tab.type === "issue" || tab.type === "pr" ? tabTone(statuses[tab.id]) : undefined} className={`group flex h-7 shrink-0 items-center rounded-md border px-1 text-xs ${drop === index ? "border-primary" : "border-transparent"} ${tintClass(tab, state.activeId === tab.id, statuses)}`}>
        {tab.type === "issue" || tab.type === "pr" ? <TabStatusIcon kind={tab.type} status={statuses[tab.id]} /> : registry[tab.type].icon}<button ref={(node) => { if (node) refs.current.set(tab.id, node); else refs.current.delete(tab.id); }} type="button" role="tab" aria-selected={state.activeId === tab.id} className={`max-w-36 truncate px-1 ${tab.type === "file" && tab.preview ? "italic" : ""}`} onClick={() => dispatch({ type: "activate", id: tab.id })} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); dispatch({ type: "close", id: tab.id }); } }} onDoubleClick={() => dispatch({ type: "pin", id: tab.id })} onKeyDown={(event) => { if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); move(index, Math.max(0, Math.min(state.tabs.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)))); } }}>{registry[tab.type].title(tab)}</button>
        <button type="button" aria-label={`Close ${registry[tab.type].title(tab)}`} onClick={() => dispatch({ type: "close", id: tab.id })}><X className="size-3" /></button>
      </div>)}
    </div>
    <div className="relative"><button type="button" aria-label="List tabs" aria-expanded={overflow} onClick={() => setOverflow(!overflow)}><ChevronDown className="size-4" /></button>{overflow && <div className="absolute right-0 z-50 min-w-40 rounded border bg-popover p-1 shadow-md">{state.tabs.map((tab) => <button className="block w-full px-2 py-1 text-left text-xs" key={tab.id} onClick={() => { dispatch({ type: "activate", id: tab.id }); setOverflow(false); }}>{registry[tab.type].title(tab)}</button>)}</div>}</div>
    <div className="relative"><button type="button" aria-label="New tab" aria-expanded={picker} onClick={() => setPicker(!picker)}><Plus className="size-4" /></button>{picker && <div className="absolute right-0 z-50 min-w-40 rounded border bg-popover p-1 shadow-md">{(["github-list", "git", "issue", "pr", "files", "file", "terminal", "ssh"] as const).map((type) => <button key={type} className="block w-full px-2 py-1 text-left text-xs" onClick={() => { openType(type); setPicker(false); }}>{({ "github-list": "GitHub", git: "Git", issue: "Issue", pr: "Pull request", files: "Files", file: "File", terminal: "Terminal", ssh: "SSH" })[type]}</button>)}</div>}</div>
  </div>;
}

function tintClass(tab: RightPanelTab, active: boolean, statuses: Record<string, TabStatus>): string {
  if (tab.type !== "issue" && tab.type !== "pr") return active ? "bg-accent text-accent-foreground" : "text-muted-foreground";
  return toneClass[tabTone(statuses[tab.id])][active ? "active" : "idle"];
}
