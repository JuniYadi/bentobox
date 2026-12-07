import { useMessageScroller, useMessageScrollerVisibility } from "./message-scroller";

/** @adr ADR-0070.D3 */
export function ScrollRail({ turns }: { turns: string[] }) {
  const { currentAnchorId } = useMessageScrollerVisibility();
  const { scrollToMessage } = useMessageScroller();
  if (!turns.length) return null;
  return <nav aria-label="Conversation turns" className="absolute right-4 top-1/2 z-10 flex max-h-1/2 -translate-y-1/2 flex-col gap-1 overflow-auto">
    {turns.map((id, index) => <button key={id} type="button" aria-label={`Jump to turn ${index + 1}`} aria-current={currentAnchorId === id ? "true" : undefined} onClick={() => scrollToMessage(id, { behavior: "smooth" })} className={`h-2 w-4 border-t ${currentAnchorId === id ? "border-foreground" : "border-muted-foreground"}`} />)}
  </nav>;
}
