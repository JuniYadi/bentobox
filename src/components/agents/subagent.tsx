import type * as React from "react";
import { cn } from "@/lib/utils";
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle, TraceCollapsible, TraceCollapsibleTrigger, TraceCollapsibleContent } from "@/components/ui/trace";

/** Task statuses a Subagent can show. @adr ADR-0059.D1 */
export type SubagentStatus = "queued" | "running" | "review" | "completed" | "failed" | "cancelled" | string;

/** 8px status dot: running pulses, cancelled is amber (never grey), queued and idle are grey. @adr ADR-0059.D1 */
export function subagentDotClass(status: SubagentStatus): string {
  return status === "running" ? "animate-pulse bg-success"
    : status === "failed" ? "bg-danger"
    : status === "cancelled" ? "bg-warning"
    : status === "completed" ? "bg-success"
    : "bg-muted-foreground";
}

/** Local Subagent recipe (AI Elements is not installable): a bordered container for one sub-agent. @adr ADR-0059.D1 */
export function Subagent({ className, ...props }: React.ComponentProps<typeof TraceCollapsible>) {
  return <TraceCollapsible data-slot="subagent" className={cn("flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm text-card-foreground", className)} {...props} />;
}

/** Trace-based header: status dot, title, team and harness, then status and elapsed time. @adr ADR-0059.D1 */
export function SubagentHeader({ title, team, harness, status, elapsed }: { title: string; team?: string; harness?: string; status: SubagentStatus; elapsed?: string | null }) {
  return <TraceCollapsibleTrigger className="w-full max-w-none"><Trace data-slot="subagent-header" className="gap-0">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <TraceLine className="min-w-0 text-foreground">
        <TraceIcon><span className={cn("size-2 rounded-full", subagentDotClass(status))} /></TraceIcon>
        <TraceTitle className="font-medium">{title}</TraceTitle>
        {team ? <TraceDescription className="rounded border border-border px-1.5 text-xs">{team}</TraceDescription> : null}
        {harness ? <TraceDescription className="text-xs">{harness}</TraceDescription> : null}
      </TraceLine>
      <TraceLine className="shrink-0 text-xs">
        <span className="capitalize">{status}</span>
        {elapsed ? <time className="ml-1 font-mono tabular-nums">{elapsed}</time> : null}
      </TraceLine>
    </div>
  </Trace></TraceCollapsibleTrigger>;
}

/** Row of actions at the foot of a Subagent. @adr ADR-0059.D1 */
export function SubagentActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="subagent-actions" className={cn("flex items-center justify-end gap-1.5 pt-1 text-xs", className)} {...props} />;
}

/** @adr ADR-0070.D4 */
export { TraceCollapsibleContent as SubagentContent };
