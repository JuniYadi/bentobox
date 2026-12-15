import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from "./message-scroller";
import { ScrollRail } from "./scroll-rail";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

test("[ADR-0091.D1][ADR-0091.D2] renders rail on the left, thickens active/focused ticks, shows previews, and bounds long turn lists", async () => {
  const turns = Array.from({ length: 30 }, (_, index) => ({
    id: `turn-${index + 1}`,
    label: `User prompt number ${index + 1}`,
  }));

  await act(async () => {
    root.render(
      <MessageScrollerProvider>
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              {turns.map((turn) => (
                <MessageScrollerItem key={turn.id} messageId={turn.id} scrollAnchor>
                  <div>{turn.label}</div>
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <ScrollRail turns={turns} />
        </MessageScroller>
      </MessageScrollerProvider>,
    );
  });

  const nav = container.querySelector<HTMLElement>('nav[aria-label="Conversation turns"]')!;
  expect(nav.className).toContain("left-2.5");
  expect(nav.className).not.toContain("right-4");

  const buttons = [...nav.querySelectorAll<HTMLButtonElement>("button")];
  expect(buttons).toHaveLength(20);
  expect(buttons[0].getAttribute("title")).toBe("Turn 1: User prompt number 1");
  expect(buttons[buttons.length - 1].getAttribute("title")).toBe("Turn 30: User prompt number 30");

  const firstBar = buttons[0].querySelector("span")!;
  expect(firstBar.className).toContain("group-focus-visible/tick:h-[3px]");
  expect(firstBar.className).toContain("group-focus-visible/tick:w-5");
});

test("[ADR-0091.D3] MessageScrollerButton uses elevated theme surface tokens for contrast", async () => {
  await act(async () => {
    root.render(
      <MessageScrollerProvider>
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <div>content</div>
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton direction="start" variant="outline" size="sm">↑ Jump to top</MessageScrollerButton>
          <MessageScrollerButton direction="end" variant="outline" size="sm">↓ Jump to latest</MessageScrollerButton>
        </MessageScroller>
      </MessageScrollerProvider>,
    );
  });

  const topButton = container.querySelector<HTMLButtonElement>('button[data-direction="start"]')!;
  const endButton = container.querySelector<HTMLButtonElement>('button[data-direction="end"]')!;
  for (const button of [topButton, endButton]) {
    expect(button.className).toContain("bg-popover");
    expect(button.className).toContain("border-input");
    expect(button.className).toContain("shadow-md");
  }
});
