import { useEffect, useRef } from "react";
import { useMessageScroller, useMessageScrollerScrollable } from "../../components/ui/message-scroller";

/**
 * Scroll-to-answer: when a turn that had tool activity finishes and its reply
 * appears, anchor the viewport at the start of the answer, unless the reader
 * scrolled up. Must render inside a MessageScrollerProvider.
 * @adr ADR-0058.D1
 */
export function AnswerAnchor({ answerId, resetKey }: { answerId: number | null; resetKey: number | null }) {
  const { scrollToMessage, scrollToEnd } = useMessageScroller();
  const { end: scrolledUp } = useMessageScrollerScrollable();
  const scrolledUpRef = useRef(scrolledUp);
  scrolledUpRef.current = scrolledUp;
  const seen = useRef<{ key: number | null; id: number | null } | null>(null);
  useEffect(() => {
    const previous = seen.current;
    seen.current = { key: resetKey, id: answerId };
    // First render and session switches only record the baseline; the view starts at the end.
    if (!previous || previous.key !== resetKey || answerId === null || answerId === previous.id) return;
    if (scrolledUpRef.current) return;
    // Anchoring to the answer start adds a spacer below it; only worth it when the answer
    // is taller than the viewport. A short answer fits, so follow the end and leave no blank area.
    const el = document.querySelector<HTMLElement>(`#chat [data-message-id="msg-${answerId}"]`);
    const viewport = document.getElementById("chat");
    if (el && viewport && el.getBoundingClientRect().height <= viewport.getBoundingClientRect().height) {
      scrollToEnd({ behavior: "auto" });
      return;
    }
    scrollToMessage(`msg-${answerId}`, { align: "start" });
  }, [answerId, resetKey, scrollToMessage, scrollToEnd]);
  return null;
}
