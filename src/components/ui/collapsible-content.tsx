import * as React from "react";

// Expanded state outlives a remount, keyed by message id.
const expandedIds = new Set<string>();

/** @adr ADR-0070.D2 */
export function CollapsibleContent({ children, lines = 40, streaming = false, id }: { children: React.ReactNode; lines?: number; streaming?: boolean; id?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpandedState] = React.useState(() => id !== undefined && expandedIds.has(id));
  const setExpanded = (next: boolean) => { if (id !== undefined) { if (next) expandedIds.add(id); else expandedIds.delete(id); } setExpandedState(next); };
  const [overflow, setOverflow] = React.useState(false);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
      setOverflow(node.scrollHeight > lineHeight * lines + 1);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [children, lines]);
  const open = expanded || streaming;
  return <div>
    <div className="relative" style={!open ? { maxHeight: `${lines * 1.5}em`, overflow: "hidden" } : undefined}>
      <div ref={ref}>{children}</div>
      {overflow && !open && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-background to-transparent" />}
    </div>
    {overflow && !streaming && <button type="button" className="mt-1 text-xs text-muted-foreground underline" onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : "Show more"}</button>}
  </div>;
}
