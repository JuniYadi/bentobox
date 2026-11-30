import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog } from "radix-ui";
import { Input } from "../../components/ui/input";

interface SearchResult { kind: "project" | "session" | "message"; sessionId: number | null; projectId: number | null; text: string; projectName: string | null }

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${terms.join("|")})`, "giu");
  return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>;
}
/** @adr ADR-0037.D5 */
export function CommandPalette({ open, onOpenChange, onSelect }: { open: boolean; onOpenChange: (open: boolean) => void; onSelect: (result: SearchResult) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setResults([]);
    const timer = setTimeout(() => { void invoke<SearchResult[]>("session_search", { query }).then((items) => { if (!cancelled) { setResults(items); setActive(0); setError(null); } }).catch((reason) => { if (!cancelled) setError(String(reason)); }).finally(() => { if (!cancelled) setLoading(false); }); }, 100);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, query]);
  function select(result: SearchResult) { onSelect(result); onOpenChange(false); }
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" /><Dialog.Content className="fixed left-1/2 top-[20%] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 rounded-lg border bg-background p-4 shadow-lg" onKeyDown={(event) => {
    if (event.key === "ArrowDown" && results.length) { event.preventDefault(); setActive((index) => (index + 1) % results.length); }
    else if (event.key === "ArrowUp" && results.length) { event.preventDefault(); setActive((index) => (index + results.length - 1) % results.length); }
    else if (event.key === "Enter" && results[active]) { event.preventDefault(); select(results[active]); }
  }}><Dialog.Title className="mb-3 font-semibold">Search BentoBox</Dialog.Title><Dialog.Description className="sr-only">Search projects, sessions and messages</Dialog.Description><Input autoFocus aria-label="Search BentoBox" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects, sessions and messages" />
    <div className="mt-2 max-h-80 overflow-auto" aria-busy={loading}>{error ? <p role="alert">{error}</p> : !loading && !results.length ? <p className="p-3 text-sm text-muted-foreground">No results found</p> : results.map((result, index) => <button type="button" key={`${result.kind}-${result.sessionId}-${result.projectId}-${index}`} className={`block w-full rounded p-2 text-left text-sm ${active === index ? "bg-accent" : ""}`} onMouseEnter={() => setActive(index)} onClick={() => select(result)}><span><Highlight text={result.text} query={query} /></span><span className="ml-2 text-xs text-muted-foreground">{result.kind}{result.projectName ? ` · ${result.projectName}` : ""}</span></button>)}</div>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
