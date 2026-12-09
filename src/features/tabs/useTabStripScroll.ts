import * as React from "react";

/**
 * Tracks horizontal overflow on a tablist element, translates vertical mouse-wheel
 * scrolling into horizontal scrolling, and provides directional scroll helpers.
 * @adr ADR-0076.D1
 */
export function useTabStripScroll(itemCount: number) {
  const listRef = React.useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  const updateScroll = React.useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(max - el.scrollLeft > 1);
  }, []);

  React.useEffect(() => {
    updateScroll();
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [itemCount, updateScroll]);

  const onWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
      el.scrollLeft += event.deltaY;
      updateScroll();
    }
  }, [updateScroll]);

  const scrollBy = React.useCallback((delta: number) => {
    const el = listRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") el.scrollBy({ left: delta, behavior: "smooth" });
    else el.scrollLeft += delta;
    updateScroll();
  }, [updateScroll]);

  return { listRef, canScrollLeft, canScrollRight, onScroll: updateScroll, onWheel, scrollBy };
}

/**
 * Closes a popover/menu when clicking outside `containerRef` or pressing Escape.
 * @adr ADR-0076.D1
 */
export function useDismissMenu(open: boolean, setOpen: (open: boolean) => void, containerRef: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, setOpen, containerRef]);
}

const TAB_DRAG_MIME = "application/x-bentobox-tab";

export interface TabDragPayload {
  source: "center" | "right";
  index: number;
  tabId: string;
  type: string;
  root?: string;
  path?: string;
}

let activeTabDrag: TabDragPayload | null = null;

/** Starts a tab drag and writes payload to both dataTransfer and in-memory fallback. @adr ADR-0076.D1 */
export function startTabDrag(event: React.DragEvent, payload: TabDragPayload): void {
  activeTabDrag = payload;
  try {
    event.dataTransfer?.setData(TAB_DRAG_MIME, JSON.stringify(payload));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  } catch { /* dataTransfer may be read-only in synthetic test events */ }
}

/** Reads the active tab drag payload from dataTransfer or in-memory fallback. @adr ADR-0076.D1 */
export function readTabDrag(event: React.DragEvent): TabDragPayload | null {
  try {
    const raw = event.dataTransfer?.getData(TAB_DRAG_MIME);
    if (raw) return JSON.parse(raw) as TabDragPayload;
  } catch { /* ignore invalid JSON */ }
  return activeTabDrag;
}

/** Clears the in-memory drag payload on drag end or drop. @adr ADR-0076.D1 */
export function clearTabDrag(): void {
  activeTabDrag = null;
}
