import * as React from "react";
import { BrainIcon, ChevronRightIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** Title for a finished reasoning block. @adr ADR-0073.D1 */
export function reasoningLabel(streaming: boolean, seconds: number | null, running?: string): string {
  if (streaming) return running ?? "Thinking...";
  return seconds === null ? "Thought" : seconds < 1 ? "Thought for a few seconds" : `Thought for ${seconds}s`;
}

/** Reasoning block: compact inline shimmering trigger while thinking, collapsed by default with left-rail thoughts on expand. @adr ADR-0073.D1 */
export function Reasoning({ streaming, seconds, title, children, className, ...props }: { streaming: boolean; seconds: number | null; title?: string; children?: React.ReactNode; className?: string } & Omit<React.ComponentProps<typeof Collapsible>, "children">) {
  const [userOpen, setUserOpen] = React.useState<boolean | null>(null);
  const open = userOpen ?? false;
  const hasBody = React.Children.count(children) > 0;
  return <Collapsible data-slot="reasoning" data-state-streaming={streaming} open={open && hasBody} onOpenChange={setUserOpen} className={cn("w-fit max-w-full text-sm text-muted-foreground", className)} {...props}>
    <CollapsibleTrigger disabled={!hasBody} className="flex w-fit max-w-full items-center gap-1.5 rounded-md py-0.5 text-left transition-colors hover:text-foreground disabled:cursor-default disabled:hover:text-muted-foreground">
      <BrainIcon aria-hidden="true" className="size-3.5 shrink-0 opacity-70" />
      <span data-slot="reasoning-title" className={cn("truncate", streaming && "shimmer")}>{reasoningLabel(streaming, seconds, title)}</span>
      {hasBody && <ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 opacity-60 transition-transform", open && "rotate-90")} />}
    </CollapsibleTrigger>
    <CollapsibleContent className="ml-1.5 mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap border-l border-border pl-3.5 text-xs leading-relaxed text-muted-foreground">{children}</CollapsibleContent>
  </Collapsible>;
}
