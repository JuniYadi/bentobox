import { cn } from "../../lib/utils";

/** @adr ADR-0059.D2 */
export interface ContextUsageProps {
  used: number;
  size: number;
  /** Formats token counts, for example 12k. */
  format: (count: number) => string;
  className?: string;
}

/** Context recipe: compact token usage with a thin neutral meter. @adr ADR-0059.D2 */
export function ContextUsage({ used, size, format, className, ...props }: ContextUsageProps & Omit<React.ComponentProps<"span">, "children">) {
  const ratio = size > 0 ? Math.min(1, Math.max(0, used / size)) : 0;
  return <span data-slot="context" className={cn("inline-flex items-center gap-1.5 text-meta text-muted-foreground", className)} title="Context window usage reported by the agent" {...props}>
    <span data-slot="context-meter" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={size} aria-valuenow={Math.min(used, size)} className="h-1 w-8 shrink-0 overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full bg-muted-foreground/60" style={{ width: `${ratio * 100}%` }} />
    </span>
    <span>Context {format(used)} / {format(size)}</span>
  </span>;
}
