import * as React from "react";
import { cn } from "@/lib/utils";

/** Row of follow-up chips. @adr ADR-0073.D3 */
export function Suggestions({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="suggestions" role="group" aria-label="Suggested replies" className={cn("flex flex-wrap gap-2 px-1 pb-2", className)} {...props} />;
}

/** One follow-up chip; click fills the prompt. @adr ADR-0073.D3 */
export function Suggestion({ suggestion, onSelect, className, ...props }: { suggestion: string; onSelect: (text: string) => void } & Omit<React.ComponentProps<"button">, "onSelect" | "children">) {
  return <button type="button" data-slot="suggestion" className={cn("rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground hover:bg-surface-elevated hover:text-foreground", className)} onClick={() => onSelect(suggestion)} {...props}>{suggestion}</button>;
}

/** Fixed, context-based follow-ups; no model call. @adr ADR-0073.D3 */
export function followUpSuggestions(opts: { failed: boolean; changedFiles: number }): string[] {
  if (opts.failed) return ["Explain what went wrong", "Try a different approach"];
  return opts.changedFiles > 0 ? ["Run the tests", "Explain the changes", "Commit these changes"] : ["Explain in more detail", "What should I do next?"];
}
