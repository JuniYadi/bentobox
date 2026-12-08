import * as React from "react";
import { CheckIcon, CopyIcon, Loader2Icon, TerminalIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Terminal block for shell tool output: command header, running state, copy. @adr ADR-0073.D2 */
export function Terminal({ command, output, running = false, className, copyText, outputProps, ...props }: { command: string; output: string; running?: boolean; copyText?: (text: string) => Promise<boolean> | boolean; outputProps?: React.ComponentProps<"pre"> } & Omit<React.ComponentProps<"div">, "children">) {
  const [copied, setCopied] = React.useState(false);
  const body = React.useRef<HTMLPreElement>(null);
  React.useEffect(() => { if (running && body.current) body.current.scrollTop = body.current.scrollHeight; }, [output, running]);
  const copy = async () => {
    const ok = copyText ? await copyText(output) : await navigator.clipboard.writeText(output).then(() => true, () => false);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 1500);
  };
  return <div data-slot="terminal" data-running={running} className={cn("overflow-hidden rounded-md border border-border bg-zinc-950 font-mono text-xs text-zinc-100", className)} {...props}>
    <div data-slot="terminal-header" className="flex items-start gap-2 border-b border-zinc-800 px-3 py-1.5 text-zinc-400">
      <TerminalIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span data-slot="terminal-command" className="min-w-0 flex-1 whitespace-pre-wrap break-all">{command}</span>
      {running && <Loader2Icon role="status" aria-label="Running" className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />}
      {output && <button type="button" aria-label={copied ? "Copied" : "Copy output"} className="shrink-0 rounded p-0.5 hover:text-zinc-100" onClick={() => void copy()}>{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}</button>}
    </div>
    <pre ref={body} {...outputProps} data-slot="terminal-content" className="max-h-48 overflow-auto whitespace-pre-wrap break-all p-3">{output || (running ? "" : "(no output)")}{running && <span aria-hidden="true" className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-zinc-300 align-middle" />}</pre>
  </div>;
}
