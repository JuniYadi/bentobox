import { cn } from "../../lib/utils";

/** @adr ADR-0066.D4 */
export interface ContextUsageProps {
  used: number;
  size: number;
  /** Formats token counts, for example 12k. */
  format: (count: number) => string;
  className?: string;
}

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Context recipe: a compact ring that fills with token usage; the numbers live in the tooltip. @adr ADR-0066.D4 */
export function ContextUsage({ used, size, format, className, ...props }: ContextUsageProps & Omit<React.ComponentProps<"span">, "children">) {
  const ratio = size > 0 ? Math.min(1, Math.max(0, used / size)) : 0;
  const known = size > 0;
  const label = known ? `Context ${format(used)} / ${format(size)}` : "Context usage not reported yet";
  return <span data-slot="context" className={cn("inline-flex size-7 shrink-0 items-center justify-center text-muted-foreground", className)} title={known ? `${label} (${Math.round(ratio * 100)}%)` : label} {...props}>
    <svg data-slot="context-meter" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={known ? size : undefined} aria-valuenow={known ? Math.min(used, size) : undefined} viewBox="0 0 20 20" className="size-5 -rotate-90">
      <circle cx="10" cy="10" r={RADIUS} fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle cx="10" cy="10" r={RADIUS} fill="none" strokeWidth="2.5" strokeLinecap="round" className={ratio >= 0.9 ? "stroke-warning" : "stroke-muted-foreground/70"} strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - ratio)} data-ratio={ratio} />
    </svg>
    <span className="sr-only">{label}</span>
  </span>;
}
