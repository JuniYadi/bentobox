import { isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js";
import { routeGitHubLink } from "../../features/github/links";
import { routeFileLink } from "../../features/files/links";

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copyError, setCopyError] = useState(false);
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : {};
  const source = String(code.children ?? "").replace(/\n$/, "");
  const language = /language-([^\s]+)/.exec(code.className ?? "")?.[1];
  const highlighted = language && hljs.getLanguage(language) ? hljs.highlight(source, { language }).value : null;
  return <div className="my-3 overflow-hidden rounded-md border border-border">
    <div className="flex items-center justify-between bg-muted px-3 py-1 text-xs text-muted-foreground">
      <span>{language ?? "text"}</span>
      <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(source); setCopyError(false); } catch { setCopyError(true); } }}>Copy</button>
    </div>
    {copyError && <span role="alert">Copy unavailable</span>}
    <pre className="overflow-x-auto p-3"><code className={code.className}>{highlighted ? <span dangerouslySetInnerHTML={{ __html: highlighted }} /> : source}</code></pre>
  </div>;
}

function openLink(href?: string) {
  if (!href) return;
  if (!(href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:"))) { routeFileLink(href); return; }
  void routeGitHubLink(href).then((handled) => (handled ? undefined : openUrl(href))).catch(() => {});
}

/** @adr ADR-0034.D2 */
export function Markdown({ source, onOpenLink }: { source: string; onOpenLink?: (href: string) => boolean }) {
  return <article className="markdown break-words"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]} components={{
    p: ({ children }) => <p>{Array.isArray(children) ? children.map((child, index) => typeof child === "string" ? fileReferences(child, onOpenLink, index) : child) : typeof children === "string" ? fileReferences(children, onOpenLink, 0) : children}</p>,
    a: ({ href, children }) => <a href={href} onClick={(event) => { event.preventDefault(); if (!href || !onOpenLink?.(href)) openLink(href); }} onAuxClick={(event) => { event.preventDefault(); if (!href || !onOpenLink?.(href)) openLink(href); }} className="text-primary underline">{children}</a>,
    code: ({ children, className }) => {
      const text = String(children ?? "");
      const path = text.replace(/^@/, "");
      return !className && /^[\w./-]+\.[\w-]+$/.test(path) ? <code><button type="button" onClick={() => { if (!onOpenLink?.(path)) routeFileLink(path); }}>{children}</button></code> : <code className={className}>{children}</code>;
    },
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    img: () => null,
  }}>{source}</ReactMarkdown></article>;
}

/** @adr ADR-0068.D6 */
function fileReferences(text: string, onOpenLink: ((href: string) => boolean) | undefined, key: number): ReactNode {
  const pattern = /\b(?:[\w.-]+\/)*[\w-]+\.[\w-]+\b/g;
  const parts: ReactNode[] = [];
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    const path = match[0];
    if (!path.includes("/") && !/\.(?:md|markdown|mdx|txt|ts|tsx|js|jsx|json|rs|toml|yaml|yml|css|html|py|sh|go|c|h|cpp)$/i.test(path)) continue;
    parts.push(text.slice(position, index));
    parts.push(<button type="button" className="underline" key={`${key}:${index}`} onClick={() => { if (!onOpenLink?.(path)) routeFileLink(path); }}>{path}</button>);
    position = index + path.length;
  }
  parts.push(text.slice(position));
  return parts;
}
