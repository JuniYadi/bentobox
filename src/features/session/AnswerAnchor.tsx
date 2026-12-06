import { useEffect, useRef } from "react";
import { useMessageScroller, useMessageScrollerScrollable } from "../../components/ui/message-scroller";

/**
 * Scroll-to-answer: when a turn that had tool activity finishes and its reply
 * appears, anchor the viewport at the start of the answer, unless the reader
 * scrolled up. Must render inside a MessageScrollerProvider.
 * @adr ADR-0058.D1
 */
export function AnswerAnchor({ answerId, resetKey }: { answerId: number | null; resetKey: number | null }) {
  const { scrollToMessage } = useMessageScroller();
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
    scrollToMessage(`msg-${answerId}`, { align: "start" });
  }, [answerId, resetKey, scrollToMessage]);
  return null;
}
