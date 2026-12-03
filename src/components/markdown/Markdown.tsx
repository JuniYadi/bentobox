import { isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js";
import { routeGitHubLink } from "../../features/github/links";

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
  if (!href || !(href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:"))) return;
  void routeGitHubLink(href).then((handled) => (handled ? undefined : openUrl(href))).catch(() => {});
}

/** @adr ADR-0034.D2 */
export function Markdown({ source }: { source: string }) {
  return <article className="markdown break-words"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]} components={{
    a: ({ href, children }) => <a href={href} onClick={(event) => { event.preventDefault(); openLink(href); }} onAuxClick={(event) => { event.preventDefault(); openLink(href); }} className="text-primary underline">{children}</a>,
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    img: () => null,
  }}>{source}</ReactMarkdown></article>;
}
