import { useEffect, useState } from "react";
import { Image as ImageIcon, X } from "lucide-react";
import { attachmentLabel, attachmentReadImage } from "./attachments";

export interface ImagePreviewTarget {
  path: string;
  src: string;
}

function ChatImageThumbnail({ path, onPreview }: { path: string; onPreview: (target: ImagePreviewTarget) => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const label = attachmentLabel(path);

  useEffect(() => {
    let active = true;
    setSrc(null);
    setFailed(false);
    void attachmentReadImage(path)
      .then((url) => { if (active) setSrc(url); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [path]);

  return (
    <button
      type="button"
      title={path}
      aria-label={`Preview image ${label}`}
      disabled={!src}
      onClick={() => { if (src) onPreview({ path, src }); }}
      className="group relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/60 text-muted-foreground transition-colors hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
    >
      {src ? (
        <img src={src} alt={label} className="h-full w-full object-cover transition-transform group-hover:scale-105" />
      ) : (
        <div className="flex flex-col items-center gap-1 px-1.5 text-center">
          <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="max-w-full truncate text-[10px] leading-tight">{failed ? label : "Loading…"}</span>
        </div>
      )}
    </button>
  );
}

/** Renders clickable image attachment thumbnails inside user chat bubbles. @adr ADR-0034.D1 */
export function ChatImageAttachments({ paths, onPreview }: { paths: string[]; onPreview: (target: ImagePreviewTarget) => void }) {
  if (paths.length === 0) return null;
  return (
    <div data-slot="chat-image-attachments" className="mt-2 flex flex-wrap gap-2">
      {paths.map((path) => (
        <ChatImageThumbnail key={path} path={path} onPreview={onPreview} />
      ))}
    </div>
  );
}

/** Full-size modal preview for a clicked chat image attachment. @adr ADR-0034.D1 */
export function ImagePreviewModal({ preview, onClose }: { preview: ImagePreviewTarget | null; onClose: () => void }) {
  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [preview, onClose]);

  if (!preview) return null;
  const label = attachmentLabel(preview.path);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Image preview: ${label}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">{label}</p>
            <p className="truncate font-mono text-xs text-muted-foreground" title={preview.path}>{preview.path}</p>
          </div>
          <button
            type="button"
            aria-label="Close image preview"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black/20 p-4">
          <img src={preview.src} alt={label} className="max-h-[80vh] max-w-[88vw] rounded object-contain" />
        </div>
      </div>
    </div>
  );
}
