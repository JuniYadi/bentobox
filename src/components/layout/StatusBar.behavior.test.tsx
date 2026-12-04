import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../ui/tooltip";
import { QuotaIndicators, StatusBar } from "./StatusBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D5] an unavailable quota remains explicitly labeled", () => {
  const markup = renderToStaticMarkup(<TooltipProvider><QuotaIndicators states={[]} /></TooltipProvider>);
  expect(markup).toContain('aria-label="quota: unavailable"');
});

test("[ADR-0027.D5] latest task context is visible without reported cost or tokens", async () => {
  let context = { used: 250, size: 2000, plan_task_id: "task-b" as string | null };
  let emit: (event: { payload: { sessionId: number; eventId: number } }) => void = () => { throw new Error("runner listener not registered"); };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: (callback: typeof emit) => { emit = callback; return 1; },
    invoke: async (command: string) => {
      if (command === "list_detected_harnesses") return [];
      if (command === "gh_check_status") return { installed: false, authenticated: false, message: "Unavailable" };
      if (command === "plugin:event|listen") return 1;
      if (command === "get_session_usage") return { session_id: 42, context, total: { input_tokens: 0, output_tokens: 0, tokens_reported: false, costs: {} }, tasks: {}, skipped_events: 1, reported_events: 0 };
      return null;
    },
  } });
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<StatusBar selectedSessionId={42} />));
  expect(container.textContent).toContain("Tokens unavailable");
  expect(container.textContent).toContain("Context 250 / 2,000 (13%) · latest snapshot · task task-b");
  expect(container.textContent).not.toContain("0 tokens");
  context = { used: 100, size: 1000, plan_task_id: "task-a" };
  await act(async () => { emit({ payload: { sessionId: 42, eventId: 1 } }); });
  expect(container.textContent).toContain("Context 100 / 1,000 (10%) · latest snapshot · task task-a");
  expect(container.textContent).not.toContain("task task-b");
  context = { used: 50, size: 1000, plan_task_id: null };
  await act(async () => { emit({ payload: { sessionId: 42, eventId: 2 } }); });
  expect(container.textContent).toContain("latest snapshot · task unknown");
  await act(async () => root.unmount());
  container.remove();
});
