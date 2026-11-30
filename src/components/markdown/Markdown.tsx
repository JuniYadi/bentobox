import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { openGitHubUrl } from "../../features/github/api";

/** @adr ADR-0026.D2 */
export function Markdown({ source }: { source: string }) {
  return (
    <div className="max-w-none break-words text-sm leading-relaxed [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_pre]:overflow-auto [&_ul]:list-disc">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children, ...props }) => (
        <a {...props} href={href} onClick={(event) => { event.preventDefault(); if (href) void openGitHubUrl(href); }}>{children}</a>
      ) }}>{source}</ReactMarkdown>
    </div>
  );
}
