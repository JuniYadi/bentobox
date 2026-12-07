import * as React from "react";
import { BrainIcon, ChevronDownIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** Title for a finished reasoning block. @adr ADR-0073.D1 */
export function reasoningLabel(streaming: boolean, seconds: number | null, running?: string): string {
  if (streaming) return running ?? "Thinking...";
  return seconds === null ? "Thought" : seconds < 1 ? "Thought for a few seconds" : `Thought for ${seconds}s`;
}

/** Reasoning block: shimmering title while the agent thinks, collapsible thoughts after. @adr ADR-0073.D1 */
export function Reasoning({ streaming, seconds, title, children, className, ...props }: { streaming: boolean; seconds: number | null; title?: string; children?: React.ReactNode; className?: string } & Omit<React.ComponentProps<typeof Collapsible>, "children">) {
  const [userOpen, setUserOpen] = React.useState<boolean | null>(null);
  const open = userOpen ?? streaming;
  const hasBody = React.Children.count(children) > 0;
  return <Collapsible data-slot="reasoning" data-state-streaming={streaming} open={open && hasBody} onOpenChange={setUserOpen} className={cn("text-sm text-muted-foreground", className)} {...props}>
    <CollapsibleTrigger disabled={!hasBody} className="flex w-fit items-center gap-2 rounded-md text-left hover:text-foreground disabled:cursor-default disabled:hover:text-muted-foreground">
      <BrainIcon aria-hidden="true" className="size-4 shrink-0" />
      <span data-slot="reasoning-title" className={cn(streaming && "shimmer")}>{reasoningLabel(streaming, seconds, title)}</span>
      {hasBody && <ChevronDownIcon aria-hidden="true" className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} />}
    </CollapsibleTrigger>
    <CollapsibleContent className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap border-l border-border pl-3 text-xs">{children}</CollapsibleContent>
  </Collapsible>;
}
