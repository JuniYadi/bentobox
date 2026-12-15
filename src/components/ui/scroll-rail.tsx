import { useMessageScroller, useMessageScrollerVisibility } from "./message-scroller";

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
    for (let step = 1; step <= remaining; step += 1) {
      const idx = Math.round((step * (total - 1)) / (remaining + 1));
      picked.add(idx);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

/** @adr ADR-0070.D3 @adr ADR-0091.D1 @adr ADR-0091.D2 */
export function ScrollRail({ turns }: { turns: Array<string | ScrollRailTurn> }) {
  const { currentAnchorId } = useMessageScrollerVisibility();
  const { scrollToMessage } = useMessageScroller();
  const normalized = normalizeTurns(turns);
  if (!normalized.length) return null;

  const activeIndex = normalized.findIndex((item) => item.id === currentAnchorId);
  const visibleIndices = sampleTurnIndices(normalized.length, activeIndex, MAX_RAIL_TICKS);

  return (
    <nav aria-label="Conversation turns" className="absolute left-2.5 top-1/2 z-10 flex -translate-y-1/2 flex-col items-start gap-1">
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
