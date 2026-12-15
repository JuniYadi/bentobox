import { useEffect, useRef, useState } from "react";
import { useMessageScroller } from "./message-scroller";

const PREVIOUS_ITEM_PEEK = 64;

/** @adr ADR-0070.D3 */
export function ScrollRail({ turns }: { turns: string[] }) {
  const { scrollToMessage } = useMessageScroller();
  const navRef = useRef<HTMLElement>(null);
  const [currentAnchorId, setCurrentAnchorId] = useState<string | null>(null);

  useEffect(() => {
    const viewport = navRef.current?.parentElement?.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]');
    if (!viewport || !turns.length) {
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
      for (const id of turns) {
        const el = byId.get(id);
        if (el && el.getBoundingClientRect().top <= threshold) active = id;
      }
      setCurrentAnchorId((prev) => (prev === active ? prev : active));
    };
    sync();
    viewport.addEventListener("scroll", sync, { passive: true });
    return () => viewport.removeEventListener("scroll", sync);
  }, [turns]);

  if (!turns.length) return null;
  return <nav ref={navRef} aria-label="Conversation turns" className="absolute right-4 top-1/2 z-10 flex max-h-1/2 -translate-y-1/2 flex-col gap-1 overflow-auto">
    {turns.map((id, index) => <button key={id} type="button" aria-label={`Jump to turn ${index + 1}`} aria-current={currentAnchorId === id ? "true" : undefined} onClick={() => scrollToMessage(id, { behavior: "smooth" })} className={`h-2 w-4 border-t ${currentAnchorId === id ? "border-foreground" : "border-muted-foreground"}`} />)}
  </nav>;
}
