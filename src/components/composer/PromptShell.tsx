import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/** @adr ADR-0058.D2 */
export interface PromptShellProps {
  editor: ReactNode;
  attachments?: ReactNode;
  /** Notices rendered between editor/attachments and the toolbar (fork source, errors, hints). */
  notices?: ReactNode;
  /** Left toolbar area: model picker, mode, options. */
  toolbar?: ReactNode;
  /** Right area: submit or stop button. */
  submit?: ReactNode;
  className?: string;
}

/** Prompt Input recipe: composer container with editor, attachments, toolbar and submit slots. @adr ADR-0058.D2 */
export function PromptShell({ editor, attachments, notices, toolbar, submit, className }: PromptShellProps) {
  return <div data-slot="prompt-input" className={cn("relative flex flex-col rounded-xl border border-input bg-background focus-within:ring-1 focus-within:ring-ring", className)}>
    <div data-slot="prompt-input-editor" className="min-w-0">{editor}</div>
    {attachments && <div data-slot="prompt-input-attachments" className="px-3 pb-1">{attachments}</div>}
    {notices && <div data-slot="prompt-input-notices">{notices}</div>}
    {(toolbar || submit) && <div data-slot="prompt-input-toolbar" className="flex flex-wrap items-center gap-2 p-2">
      <div data-slot="prompt-input-tools" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{toolbar}</div>
      {submit && <div data-slot="prompt-input-submit" className="ml-auto flex shrink-0 items-center">{submit}</div>}
    </div>}
  </div>;
}
