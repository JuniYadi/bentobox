import * as React from "react";
import { cn } from "@/lib/utils";

/** Local Confirmation recipe: a titled question with an explanation and actions. @adr ADR-0059.D2 */
export function Confirmation({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="confirmation" className={cn("w-full max-w-sm rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg", className)} {...props} />;
}

/** @adr ADR-0059.D2 */
export function ConfirmationTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="confirmation-title" className={cn("mb-2 text-sm font-medium", className)} {...props} />;
}

/** @adr ADR-0059.D2 */
export function ConfirmationDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="confirmation-description" className={cn("mb-4 text-xs text-muted-foreground", className)} {...props} />;
}

/** Error line with a 8px danger dot, never a filled alert. @adr ADR-0059.D2 */
export function ConfirmationError({ children }: { children: React.ReactNode }) {
  return <p role="alert" data-slot="confirmation-error" className="mb-3 flex items-center gap-1.5 text-xs text-foreground">
    <span className="size-2 shrink-0 rounded-full bg-danger" />
    <span>{children}</span>
  </p>;
}

/** @adr ADR-0059.D2 */
export function ConfirmationActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="confirmation-actions" className={cn("flex justify-end gap-2", className)} {...props} />;
}
