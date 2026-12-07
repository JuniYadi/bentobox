import { cn } from "../../lib/utils";
import { Progress } from "../ui/progress";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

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

/** Context recipe: a high-contrast ring; hover or focus opens a Context card with the numbers. @adr ADR-0073.D4 */
export function ContextUsage({ used, size, format, className, ...props }: ContextUsageProps & Omit<React.ComponentProps<"span">, "children">) {
  const ratio = size > 0 ? Math.min(1, Math.max(0, used / size)) : 0;
  const known = size > 0;
  const percent = Math.round(ratio * 100);
  const label = known ? `Context ${format(used)} / ${format(size)}` : "Context usage not reported yet";
  return <TooltipProvider><Tooltip>
    <TooltipTrigger asChild>
      <span data-slot="context" tabIndex={0} className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)} {...props}>
        <svg data-slot="context-meter" role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={known ? size : undefined} aria-valuenow={known ? Math.min(used, size) : undefined} viewBox="0 0 20 20" className="size-5 -rotate-90">
          <circle cx="10" cy="10" r={RADIUS} fill="none" strokeWidth="2.5" className="stroke-foreground/25" />
          <circle cx="10" cy="10" r={RADIUS} fill="none" strokeWidth="2.5" strokeLinecap="round" className={ratio >= 0.9 ? "stroke-warning" : "stroke-foreground"} strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - ratio)} data-ratio={ratio} />
        </svg>
        <span className="sr-only">{label}</span>
      </span>
    </TooltipTrigger>
    <TooltipContent side="top" className="min-w-40 p-0">
      <div data-slot="context-card" className="space-y-1.5 p-3">
        {known ? <>
          <div className="flex items-center justify-between gap-4 text-xs"><span>{percent}%</span><span className="tabular-nums">{format(used)} / {format(size)}</span></div>
          <Progress value={percent} aria-label="Context used" className="h-1 bg-background/25 [&>*]:bg-background" />
        </> : <p className="text-xs">Context usage not reported yet</p>}
      </div>
    </TooltipContent>
  </Tooltip></TooltipProvider>;
}
