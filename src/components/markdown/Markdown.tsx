import { isValidElement, useEffect, useState, type ReactNode } from "react";
import { Check, Copy, Loader2, Play, Terminal } from "lucide-react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js";
import { routeGitHubLink } from "../../features/github/links";
import { routeJiraLink } from "../../features/atlassian/links";
import { routeFileLink } from "../../features/files/links";
import { isPreviewableUrl } from "../../features/preview/api";
import { routeWebPreviewLink } from "../../features/preview/links";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../ui/context-menu";

const SHELL_LANGUAGES = new Set(["sh", "bash", "zsh", "shell", "fish", "console", "terminal"]);

function CodeBlock({
  children,
  onRunCommand,
  onRunInTerminal,
}: {
  children?: ReactNode;
  onRunCommand?: (command: string) => Promise<void> | void;
  onRunInTerminal?: (command: string) => Promise<void> | void;
}) {
  const [copyError, setCopyError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [execState, setExecState] = useState<{ action: "run" | "terminal"; status: "running" | "sent" } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);

  useEffect(() => {
    if (execState?.status !== "sent") return;
    const timeout = setTimeout(() => setExecState((current) => (current?.status === "sent" ? null : current)), 2000);
    return () => clearTimeout(timeout);
  }, [execState]);

  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : {};
  const source = String(code.children ?? "").replace(/\n$/, "");
  const language = /language-([^\s]+)/.exec(code.className ?? "")?.[1];
  const highlighted = language && hljs.getLanguage(language) ? hljs.highlight(source, { language }).value : null;
  const isShell = Boolean(language && SHELL_LANGUAGES.has(language.toLowerCase()) && source.trim());
  const canRun = Boolean(onRunCommand && isShell);
  const canRunInTerminal = Boolean(onRunInTerminal && isShell);
  const isRunning = execState?.status === "running";

  const execute = async (action: "run" | "terminal", fn?: (command: string) => Promise<void> | void) => {
    if (!fn || isRunning) return;
    setExecState({ action, status: "running" });
    setRunError(null);
    try {
      await fn(source);
      setExecState({ action, status: "sent" });
    } catch (error) {
      setExecState(null);
      setRunError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopyError(false);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  };

  return <div className="my-3 overflow-hidden rounded-md border border-border">
    <div className="flex items-center justify-between bg-muted px-3 py-1 text-xs text-muted-foreground">
      <span>{language ?? "text"}</span>
      <div className="flex items-center gap-2">
        {canRun && (
          <button
            type="button"
            disabled={isRunning}
            title="Run in terminal and send output to chat"
            onClick={() => void execute("run", onRunCommand)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-foreground hover:bg-accent disabled:opacity-50"
          >
            {execState?.action === "run" && execState.status === "running"
              ? <Loader2 className="size-3 animate-spin" />
              : execState?.action === "run" && execState.status === "sent"
                ? <Check className="size-3 animate-in zoom-in-75 fade-in duration-150 motion-reduce:animate-none" />
                : <Play className="size-3" />}
            <span>{execState?.action === "run" ? (execState.status === "running" ? "Running…" : "Sent") : "Run"}</span>
          </button>
        )}
        {canRunInTerminal && (
          <button
            type="button"
            disabled={isRunning}
            title="Run in terminal without sending output to chat"
            onClick={() => void execute("terminal", onRunInTerminal)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-foreground hover:bg-accent disabled:opacity-50"
          >
            {execState?.action === "terminal" && execState.status === "running"
              ? <Loader2 className="size-3 animate-spin" />
              : execState?.action === "terminal" && execState.status === "sent"
                ? <Check className="size-3 animate-in zoom-in-75 fade-in duration-150 motion-reduce:animate-none" />
                : <Terminal className="size-3" />}
            <span>{execState?.action === "terminal" ? (execState.status === "running" ? "Running…" : "Sent") : "Run in terminal"}</span>
          </button>
        )}
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy"}
          data-copied={copied || undefined}
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied
            ? <Check className="size-3 text-foreground animate-in zoom-in-75 fade-in duration-150 motion-reduce:animate-none" aria-hidden="true" />
            : <Copy className="size-3" aria-hidden="true" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </div>
    {copyError && <span role="alert">Copy unavailable</span>}
    {runError && <div role="alert" className="border-b border-border bg-destructive/10 px-3 py-1 text-xs text-destructive">{runError}</div>}
    <pre className="overflow-x-auto p-3"><code className={code.className}>{highlighted ? <span dangerouslySetInnerHTML={{ __html: highlighted }} /> : source}</code></pre>
  </div>;
}

function openLink(href?: string) {
  if (!href) return;
  if (!(href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:"))) { routeFileLink(href); return; }
  void routeGitHubLink(href)
    .then(async (handled) => {
      if (handled) return undefined;
      if (await routeJiraLink(href)) return undefined;
      if (isPreviewableUrl(href) && routeWebPreviewLink(href)) return undefined;
      return openUrl(href);
    })
    .catch(() => {});
}

function stripFileLineSuffix(value: string): string {
  return value.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/i, "");
}

function withFileReferences(children: ReactNode, onOpenLink: ((href: string) => boolean) | undefined): ReactNode {
  if (typeof children === "string") return fileReferences(children, onOpenLink, 0);
  if (Array.isArray(children)) return children.map((child, index) => (typeof child === "string" ? fileReferences(child, onOpenLink, index) : child));
  return children;
}

function urlTransform(url: string): string {
  if (/^file:/i.test(url)) return url;
  return defaultUrlTransform(url);
}

function remarkSoftBreaks() {
  return (tree: { type?: string; children?: Array<{ type?: string; value?: string; children?: unknown[] }>; value?: string }) => {
    const visit = (node: { type?: string; children?: Array<{ type?: string; value?: string; children?: unknown[] }>; value?: string }) => {
      if (!node.children || node.type === "code" || node.type === "inlineCode") return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "text" && typeof child.value === "string" && child.value.includes("\n")) {
          const parts = child.value.split("\n");
          const replacement: Array<{ type: string; value?: string }> = [];
          parts.forEach((part, index) => {
            if (part) replacement.push({ type: "text", value: part });
            if (index < parts.length - 1) replacement.push({ type: "break" });
          });
          node.children.splice(i, 1, ...replacement);
          i += replacement.length - 1;
        } else {
          visit(child as { type?: string; children?: Array<{ type?: string; value?: string; children?: unknown[] }>; value?: string });
        }
      }
    };
    visit(tree);
  };
}

/** @adr ADR-0034.D2 @adr ADR-0094.D1 @adr ADR-0094.D2 */
export function Markdown({
  source,
  onOpenLink,
  onRunCommand,
  onRunInTerminal,
  breaks = false,
}: {
  source: string;
  onOpenLink?: (href: string) => boolean;
  onRunCommand?: (command: string) => Promise<void> | void;
  onRunInTerminal?: (command: string) => Promise<void> | void;
  breaks?: boolean;
}) {
  return <article className="markdown break-words"><ReactMarkdown remarkPlugins={breaks ? [remarkGfm, remarkSoftBreaks] : [remarkGfm]} skipHtml disallowedElements={["img"]} urlTransform={urlTransform} components={{
    p: ({ children }) => <p>{withFileReferences(children, onOpenLink)}</p>,
    li: ({ children }) => <li>{withFileReferences(children, onOpenLink)}</li>,
    blockquote: ({ children }) => <blockquote>{withFileReferences(children, onOpenLink)}</blockquote>,
    td: ({ children }) => <td>{withFileReferences(children, onOpenLink)}</td>,
    th: ({ children }) => <th>{withFileReferences(children, onOpenLink)}</th>,
    strong: ({ children }) => <strong>{withFileReferences(children, onOpenLink)}</strong>,
    em: ({ children }) => <em>{withFileReferences(children, onOpenLink)}</em>,
    a: ({ href, children }) => {
      const link = <a href={href} onClick={(event) => { event.preventDefault(); if (!href || !onOpenLink?.(href)) openLink(href); }} onAuxClick={(event) => { event.preventDefault(); if (!href || !onOpenLink?.(href)) openLink(href); }} className="text-primary underline">{children}</a>;
      if (!href || !isPreviewableUrl(href)) return link;
      return (
        <ContextMenu>
          <ContextMenuTrigger asChild>{link}</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => { if (!onOpenLink?.(href)) openLink(href); }}>Open in Browser</ContextMenuItem>
            <ContextMenuItem onSelect={() => { void openUrl(href).catch(() => {}); }}>Open in External Browser</ContextMenuItem>
            <ContextMenuItem onSelect={() => { void navigator.clipboard?.writeText(href).catch(() => {}); }}>Copy Link</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      );
    },
    code: ({ children, className }) => {
      const text = String(children ?? "");
      const path = stripFileLineSuffix(text.replace(/^@/, ""));
      return !className && /^(?:file:\/\/(?:localhost)?\/[\w./%-]+|[\w./-]+)\.[\w-]+$/.test(path) ? <code><button type="button" className="cursor-pointer underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground" onClick={() => { if (!onOpenLink?.(path)) routeFileLink(path); }}>{children}</button></code> : <code className={className}>{children}</code>;
    },
    pre: ({ children }) => <CodeBlock onRunCommand={onRunCommand} onRunInTerminal={onRunInTerminal}>{children}</CodeBlock>,
    img: () => null,
  }}>{source}</ReactMarkdown></article>;
}

/** @adr ADR-0068.D6 */
function fileReferences(text: string, onOpenLink: ((href: string) => boolean) | undefined, key: number): ReactNode {
  const pattern = /(^|[\s(\['"<>])((?:file:\/\/(?:localhost)?\/|\/)?(?:[\w.-]+\/)*[\w-]+\.[\w-]+(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)?)\b/g;
  const parts: ReactNode[] = [];
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    const prefix = match[1];
    const raw = match[2];
    const start = match.index + prefix.length;
    const path = stripFileLineSuffix(raw);
    if (!path.includes("/") && !/\.(?:md|markdown|mdx|txt|ts|tsx|js|jsx|json|rs|toml|yaml|yml|css|html|py|sh|go|c|h|cpp)$/i.test(path)) continue;
    parts.push(text.slice(position, start));
    parts.push(<button type="button" className="cursor-pointer underline" key={`${key}:${start}`} onClick={() => { if (!onOpenLink?.(path)) routeFileLink(path); }}>{raw}</button>);
    position = start + raw.length;
  }
  parts.push(text.slice(position));
  return parts;
}
