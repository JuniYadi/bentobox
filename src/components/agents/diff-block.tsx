import { Fragment } from "react";
import type * as React from "react";
import { CodeBlock, CodeBlockContent, CodeBlockLine } from "@/components/ui/code-block";
import { cn } from "@/lib/utils";

/**
 * A unified diff in a Code Block. Added and removed lines keep the ADR-0050 highlight classes
 * (`bg-success/10`, `bg-danger/10`); file headers (`+++`, `---`) are never highlighted.
 * `display` may carry the same lines with a line-number gutter (see `numberDiff`); it must have the same line count.
 *
 * @adr ADR-0059.D2
 */
export function DiffBlock({ diff, display, className, contentClassName, ...contentProps }: { diff: string; display?: string; className?: string; contentClassName?: string } & Omit<React.ComponentProps<"pre">, "children" | "className">) {
  const raw = diff.split("\n");
  const shown = (display ?? diff).split("\n");
  return <CodeBlock size="sm" className={cn("rounded-md", className)}>
    <CodeBlockContent {...contentProps} className={cn("py-1.5 text-meta", contentClassName)}>
      {raw.map((line, index) => <Fragment key={index}>
        <CodeBlockLine className={line.startsWith("+") && !line.startsWith("+++") ? "bg-success/10 text-success" : line.startsWith("-") && !line.startsWith("---") ? "bg-danger/10 text-danger" : line.startsWith("@@") ? "bg-muted/40 text-muted-foreground" : undefined}>{shown[index] || " "}</CodeBlockLine>
        {/* Hidden newline keeps the text content line-oriented for selection, tests and assistive tech. */}
        {index < raw.length - 1 ? <span hidden>{"\n"}</span> : null}
      </Fragment>)}
    </CodeBlockContent>
  </CodeBlock>;
}
