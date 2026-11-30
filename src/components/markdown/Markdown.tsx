import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** @adr ADR-0026.D2 */
export function Markdown({ source }: { source: string }) {
  return (
    <div className="prose prose-sm dark:prose-invert max-w-none break-words text-sm leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{source}</ReactMarkdown>
    </div>
  );
}
