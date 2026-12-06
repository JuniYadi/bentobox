import { FileText, Image as ImageIcon, X } from "lucide-react";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentGroup, AttachmentMedia, AttachmentTitle } from "../ui/attachment";
import { cn } from "../../lib/utils";
import { attachmentExtension, attachmentLabel, IMAGE_EXTENSIONS } from "../../features/session/attachments";

/** @adr ADR-0058.D2 */
export interface AttachmentChipsProps {
  /** Absolute paths of the attached files. */
  paths: string[];
  onRemove?: (path: string) => void;
  className?: string;
}

/** Composer attachment chips (ADR-0048) built on the shadcn Attachment component. @adr ADR-0058.D2 */
export function AttachmentChips({ paths, onRemove, className }: AttachmentChipsProps) {
  if (paths.length === 0) return null;
  return <AttachmentGroup role="list" data-feature="CHAT-ATTACH" aria-label="Attachments" className={cn("flex-wrap gap-1.5 py-0", className)}>
      {paths.map((path) => {
        const label = attachmentLabel(path);
        const image = IMAGE_EXTENSIONS.includes(attachmentExtension(path) ?? "");
        return <div role="listitem" key={path} className="contents" title={path}>
          <Attachment size="xs" className="min-w-0 font-mono">
            <AttachmentMedia className="bg-transparent">{image ? <ImageIcon aria-hidden="true" /> : <FileText aria-hidden="true" />}</AttachmentMedia>
            <AttachmentContent><AttachmentTitle className="max-w-48 font-normal">{label}</AttachmentTitle></AttachmentContent>
            <AttachmentActions><AttachmentAction type="button" size="icon-xs" aria-label={`Remove ${label}`} onClick={() => onRemove?.(path)}><X aria-hidden="true" /></AttachmentAction></AttachmentActions>
          </Attachment>
        </div>;
      })}
  </AttachmentGroup>;
}
