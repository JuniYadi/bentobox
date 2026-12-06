import * as React from "react";
import { cn } from "../../lib/utils";

/** Confirmation recipe: an inline request that needs an explicit decision. @adr ADR-0059.D2 */
export function Confirmation({ className, ...props }: React.ComponentProps<"section">) {
  return <section data-slot="confirmation" className={cn("rounded-t-lg border border-border bg-surface px-2.5 py-2", className)} {...props} />;
}

/** Title row: status dot, title, description and trailing controls. @adr ADR-0059.D2 */
export function ConfirmationHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="confirmation-header" className={cn("flex items-center gap-2 text-xs", className)} {...props}>
    <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
    {children}
  </div>;
}

/** @adr ADR-0059.D2 */
export function ConfirmationTitle({ className, ...props }: React.ComponentProps<"strong">) {
  return <strong data-slot="confirmation-title" className={className} {...props} />;
}

/** @adr ADR-0059.D2 */
export function ConfirmationDescription({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="confirmation-description" className={cn("text-muted-foreground", className)} {...props} />;
}

/** Warning or explanatory line under the header. @adr ADR-0059.D2 */
export function ConfirmationNote({ tone = "warning", className, ...props }: React.ComponentProps<"p"> & { tone?: "warning" | "muted" }) {
  return <p data-slot="confirmation-note" className={cn("mt-1.5 text-xs", tone === "warning" ? "text-warning" : "text-muted-foreground", className)} {...props} />;
}

/** Decision buttons and live state. @adr ADR-0059.D2 */
export function ConfirmationActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="confirmation-actions" className={cn("mt-1.5 flex items-center gap-1.5", className)} {...props} />;
}

/** @adr ADR-0059.D2 */
export function ConfirmationState({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="confirmation-state" className={cn("ml-auto text-meta text-muted-foreground", className)} {...props} />;
}
