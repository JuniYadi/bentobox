import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Confirmation, ConfirmationActions, ConfirmationHeader, ConfirmationNote, ConfirmationState, ConfirmationTitle } from "./confirmation";
import { ContextUsage } from "./context";

test("[ADR-0059.D2] Confirmation lays out header, notes, actions and state with a neutral status dot", () => {
  const html = renderToStaticMarkup(<Confirmation aria-label="Pending permission"><ConfirmationHeader><ConfirmationTitle>Permission required</ConfirmationTitle></ConfirmationHeader><ConfirmationNote>Preview incomplete</ConfirmationNote><ConfirmationActions id="permission-actions"><ConfirmationState id="permission-state">Waiting</ConfirmationState></ConfirmationActions></Confirmation>);
  expect(html).toContain('aria-label="Pending permission"');
  expect(html).toContain("Permission required");
  expect(html).toContain('id="permission-actions"');
  expect(html).toContain('id="permission-state"');
  expect(html).toContain("bg-warning");
});

test("[ADR-0066.D4] Context is a ring whose tooltip carries used and total tokens", () => {
  const html = renderToStaticMarkup(<ContextUsage used={500} size={200} format={(n) => String(n)} />);
  expect(html).toContain("Context 500 / 200");
  expect(html).toContain('aria-valuenow="200"');
  expect(html).toContain('data-ratio="1"');
});
