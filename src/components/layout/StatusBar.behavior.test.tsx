import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../ui/tooltip";
import { QuotaIndicators } from "./StatusBar";

test("[ADR-0027.D5] an unavailable quota remains explicitly labeled", () => {
  const markup = renderToStaticMarkup(<TooltipProvider><QuotaIndicators states={[]} /></TooltipProvider>);
  expect(markup).toContain("quota Unavailable");
});
