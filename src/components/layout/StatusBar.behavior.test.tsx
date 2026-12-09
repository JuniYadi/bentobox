import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../ui/tooltip";
import { QuotaIndicators } from "./StatusBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D5] an unavailable quota remains explicitly labeled", () => {
  const markup = renderToStaticMarkup(<TooltipProvider><QuotaIndicators states={[]} /></TooltipProvider>);
  expect(markup).toContain('aria-label="quota: unavailable"');
});
