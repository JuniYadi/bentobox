import { useEffect, useRef, useState } from "react";
import { useMessageScroller } from "./message-scroller";

const PREVIOUS_ITEM_PEEK = 64;

/** @adr ADR-0091.D2 */
export interface ScrollRailTurn {
  id: string;
  label?: string;
}

/** @adr ADR-0091.D2 */
export function eventTurnLabel(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const text = (payload as Record<string, unknown>).text;
  return typeof text === "string" ? text : undefined;
}

const MAX_RAIL_TICKS = 20;

function normalizeTurns(turns: Array<string | ScrollRailTurn>): ScrollRailTurn[] {
  return turns.map((turn) => (typeof turn === "string" ? { id: turn } : turn));
}

function formatTurnLabel(label?: string): string | undefined {
  if (!label) return undefined;
  const compact = label.replace(/\s+/g, " ").trim();
  if (!compact) return undefined;
  return compact.length > 48 ? `${compact.slice(0, 47)}…` : compact;
}

function sampleTurnIndices(total: number, activeIndex: number, maxTicks: number): number[] {
  if (total <= maxTicks) return Array.from({ length: total }, (_, index) => index);
  const picked = new Set<number>([0, total - 1]);
  if (activeIndex >= 0) {
    for (let offset = -3; offset <= 3; offset += 1) {
      const idx = activeIndex + offset;
      if (idx > 0 && idx < total - 1) picked.add(idx);
    }
  }
  const remaining = maxTicks - picked.size;
  if (remaining > 0) {
    const candidates = Array.from({ length: total }, (_, index) => index).filter((idx) => !picked.has(idx));
    if (candidates.length <= remaining) {
      for (const idx of candidates) picked.add(idx);
    } else {
      for (let step = 1; step <= remaining; step += 1) {
        const pick = Math.floor((step * candidates.length) / (remaining + 1));
        picked.add(candidates[pick]);
      }
    }
  }
  return [...picked].sort((a, b) => a - b);
}

/** @adr ADR-0070.D3 @adr ADR-0091.D1 @adr ADR-0091.D2 */
export function ScrollRail({ turns }: { turns: Array<string | ScrollRailTurn> }) {
  const { scrollToMessage } = useMessageScroller();
  const navRef = useRef<HTMLElement>(null);
  const [currentAnchorId, setCurrentAnchorId] = useState<string | null>(null);
  const normalized = normalizeTurns(turns);
  const turnIdsRef = useRef<string[]>([]);
  turnIdsRef.current = normalized.map((item) => item.id);
  const turnsKey = turnIdsRef.current.join("\0");

  useEffect(() => {
    const viewport = navRef.current?.parentElement?.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]');
    if (!viewport || !turnIdsRef.current.length) {
      setCurrentAnchorId(null);
      return;
    }
    const sync = () => {
      const threshold = viewport.getBoundingClientRect().top + PREVIOUS_ITEM_PEEK + 0.5;
      const byId = new Map<string, HTMLElement>();
      for (const el of viewport.querySelectorAll<HTMLElement>("[data-message-id]")) {
        const id = el.dataset.messageId;
        if (id) byId.set(id, el);
      }
      let active: string | null = null;
      for (const id of turnIdsRef.current) {
        const el = byId.get(id);
        if (el && el.getBoundingClientRect().top <= threshold) active = id;
      }
      setCurrentAnchorId((prev) => (prev === active ? prev : active));
    };
    sync();
    viewport.addEventListener("scroll", sync, { passive: true });
    return () => viewport.removeEventListener("scroll", sync);
  }, [turnsKey]);

  if (!normalized.length) return null;

  const activeIndex = normalized.findIndex((item) => item.id === currentAnchorId);
  const visibleIndices = sampleTurnIndices(normalized.length, activeIndex, MAX_RAIL_TICKS);

  return (
    <nav ref={navRef} aria-label="Conversation turns" className="absolute left-2.5 top-1/2 z-10 flex -translate-y-1/2 flex-col items-start gap-1">
      {visibleIndices.map((index) => {
        const item = normalized[index];
        const isCurrent = currentAnchorId === item.id;
        const preview = formatTurnLabel(item.label);
        const turnTitle = preview ? `Turn ${index + 1}: ${preview}` : `Jump to turn ${index + 1}`;
        return (
          <button
            key={item.id}
            type="button"
            title={turnTitle}
            aria-label={turnTitle}
            aria-current={isCurrent ? "true" : undefined}
            data-preview={preview}
            onClick={() => scrollToMessage(item.id, { behavior: "smooth" })}
            className={`group/tick relative flex h-3 items-center py-1 outline-none ${preview ? "after:pointer-events-none after:absolute after:left-full after:ml-2 after:hidden after:max-w-56 after:truncate after:rounded-md after:border after:border-input after:bg-popover after:px-2 after:py-1 after:text-xs after:text-foreground after:shadow-md after:content-[attr(data-preview)] hover:after:block focus-visible:after:block" : ""}`}
          >
            <span
              aria-hidden="true"
              className={
                isCurrent
                  ? "block h-[3px] w-5 rounded-full bg-foreground transition-all"
                  : "block h-px w-3 rounded-full bg-muted-foreground/60 transition-all group-hover/tick:h-[2px] group-hover/tick:w-4 group-hover/tick:bg-foreground/80 group-focus-visible/tick:h-[3px] group-focus-visible/tick:w-5 group-focus-visible/tick:bg-foreground"
              }
            />
          </button>
        );
      })}
    </nav>
  );
}
