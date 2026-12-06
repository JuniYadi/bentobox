import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DiffBlock } from "./diff-block";
import { Subagent, SubagentHeader, subagentDotClass } from "./subagent";
import { Confirmation, ConfirmationError, ConfirmationTitle } from "./confirmation";

/** @adr ADR-0059.D1 */
test("[ADR-0059.D1] Subagent status dots: cancelled is amber, queued and idle grey, running pulses", () => {
  expect(subagentDotClass("cancelled")).toBe("bg-warning");
  expect(subagentDotClass("queued")).toBe("bg-muted-foreground");
  expect(subagentDotClass("running")).toContain("animate-pulse");
  expect(subagentDotClass("failed")).toBe("bg-danger");
});

/** @adr ADR-0059.D1 */
test("[ADR-0059.D1] SubagentHeader shows title, harness, status and elapsed inside a Trace", () => {
  const html = renderToStaticMarkup(<Subagent><SubagentHeader title="Build" team="core" harness="claude" status="running" elapsed="0:05" /></Subagent>);
  expect(html).toContain('data-slot="trace-line"');
  expect(html).toContain("Build");
  expect(html).toContain("claude");
  expect(html).toContain("0:05");
});

/** @adr ADR-0059.D2 */
test("[ADR-0059.D2] DiffBlock keeps ADR-0050 add/remove highlighting and leaves file headers plain", () => {
  const html = renderToStaticMarkup(<DiffBlock diff={"--- a\n+++ b\n-old\n+new"} />);
  expect(html.match(/bg-success\/10/g)).toHaveLength(1);
  expect(html.match(/bg-danger\/10/g)).toHaveLength(1);
});

/** @adr ADR-0059.D2 */
test("[ADR-0059.D2] Confirmation renders a titled body and an alert with a danger dot", () => {
  const html = renderToStaticMarkup(<Confirmation><ConfirmationTitle id="t">Stop?</ConfirmationTitle><ConfirmationError>boom</ConfirmationError></Confirmation>);
  expect(html).toContain('id="t"');
  expect(html).toContain('role="alert"');
  expect(html).toContain("bg-danger");
});
