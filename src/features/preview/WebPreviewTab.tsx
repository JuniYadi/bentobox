import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ArrowRight, ExternalLink, RefreshCw } from "lucide-react";
import {
  isPreviewableUrl,
  previewClose,
  previewGoBack,
  previewGoForward,
  previewNavigate,
  previewOpen,
  previewReload,
  previewSetBounds,
  previewWebviewLabel,
} from "./api";

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [data-slot="context-menu-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"]';

function hasOpenOverlay(): boolean {
  return typeof document !== "undefined" && document.querySelector(OVERLAY_SELECTOR) !== null;
}

function normalizePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const isLocal = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[^/]+\.local)(?::\d+)?(?:\/|$)/i.test(trimmed);
  return `${isLocal ? "http" : "https"}://${trimmed}`;
}

/** @adr ADR-0090.D1 @adr ADR-0090.D3 */
export function WebPreviewTab({
  id,
  url,
  active,
  onUrlChange,
}: {
  id: string;
  url: string;
  active: boolean;
  onUrlChange?: (url: string) => void;
}) {
  const label = previewWebviewLabel(id);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [currentUrl, setCurrentUrl] = useState(url);
  const [addressInput, setAddressInput] = useState(url);
  const [error, setError] = useState<string | null>(null);
  const createdRef = useRef(false);
  const [overlayOpen, setOverlayOpen] = useState(() => hasOpenOverlay());

  useEffect(() => {
    setCurrentUrl(url);
    setAddressInput(url);
  }, [url]);

  useEffect(() => {
    let activeListener = true;
    const unlistenPromise = listen<{ label: string; url: string }>("preview:url-changed", (event) => {
      if (!activeListener || event.payload.label !== label) return;
      const nextUrl = event.payload.url;
      setCurrentUrl(nextUrl);
      setAddressInput(nextUrl);
      onUrlChange?.(nextUrl);
    });
    return () => {
      activeListener = false;
      void unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [label, onUrlChange]);

  useEffect(() => {
    if (!active || typeof MutationObserver === "undefined") {
      setOverlayOpen(false);
      return;
    }
    const check = () => setOverlayOpen(hasOpenOverlay());
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active]);

  const syncBounds = useCallback(() => {
    const node = viewportRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const bounds = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    const hasUrl = isPreviewableUrl(currentUrl);
    const shouldShow = active && !overlayOpen && hasUrl && rect.width > 0 && rect.height > 0;
    if (!createdRef.current) {
      if (!shouldShow) return;
      createdRef.current = true;
      void previewOpen(label, currentUrl, bounds).catch((err) => {
        createdRef.current = false;
        setError(err instanceof Error ? err.message : String(err));
      });
      return;
    }
    void previewSetBounds(label, bounds, shouldShow).catch((err) => {
      setError(err instanceof Error ? err.message : String(err));
    });
  }, [active, currentUrl, label, overlayOpen]);

  useEffect(() => {
    syncBounds();
  }, [syncBounds]);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncBounds());
    observer.observe(node);
    window.addEventListener("resize", syncBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncBounds);
    };
  }, [syncBounds]);

  useEffect(() => {
    return () => {
      if (createdRef.current) {
        createdRef.current = false;
        void previewClose(label).catch(() => {});
      }
    };
  }, [label]);

  const handleNavigate = (event: React.FormEvent) => {
    event.preventDefault();
    const nextUrl = normalizePreviewUrl(addressInput);
    if (!isPreviewableUrl(nextUrl)) return;
    setError(null);
    setCurrentUrl(nextUrl);
    setAddressInput(nextUrl);
    onUrlChange?.(nextUrl);
    if (createdRef.current) {
      void previewNavigate(label, nextUrl).catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <form onSubmit={handleNavigate} className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <button
          type="button"
          aria-label="Back"
          title="Back"
          disabled={!isPreviewableUrl(currentUrl)}
          className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent disabled:opacity-40"
          onClick={() => {
            if (createdRef.current) {
              void previewGoBack(label).catch((err) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            }
          }}
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label="Forward"
          title="Forward"
          disabled={!isPreviewableUrl(currentUrl)}
          className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent disabled:opacity-40"
          onClick={() => {
            if (createdRef.current) {
              void previewGoForward(label).catch((err) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            }
          }}
        >
          <ArrowRight className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label="Refresh preview"
          title="Reload"
          disabled={!isPreviewableUrl(currentUrl)}
          className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent disabled:opacity-40"
          onClick={() => {
            setError(null);
            if (createdRef.current) {
              void previewReload(label).catch((err) => {
                setError(err instanceof Error ? err.message : String(err));
              });
            } else {
              syncBounds();
            }
          }}
        >
          <RefreshCw className="size-3.5" />
        </button>
        <input
          type="text"
          aria-label="Preview URL"
          placeholder="Enter URL (https://... or http://localhost:3000)"
          autoFocus={!url}
          value={addressInput}
          onChange={(event) => setAddressInput(event.target.value)}
          className="h-6 min-w-0 flex-1 rounded border bg-muted/40 px-2 text-xs text-foreground outline-none focus:border-primary"
        />
        <button
          type="button"
          aria-label="Open in external browser"
          title="Open in External Browser"
          disabled={!isPreviewableUrl(currentUrl)}
          className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent disabled:opacity-40"
          onClick={() => { if (isPreviewableUrl(currentUrl)) void openUrl(currentUrl).catch(() => {}); }}
        >
          <ExternalLink className="size-3.5" />
        </button>
      </form>
      {error && (
        <div role="alert" className="border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}
      <div ref={viewportRef} data-testid="web-preview-viewport" className="min-h-0 flex-1" />
    </div>
  );
}
