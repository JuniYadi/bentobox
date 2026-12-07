import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Confirmation, ConfirmationActions, ConfirmationHeader, ConfirmationNote, ConfirmationState, ConfirmationTitle } from "./confirmation";
import { ContextUsage } from "./context";
import { Reasoning } from "./reasoning";
import { Suggestion, Suggestions, followUpSuggestions } from "./suggestion";
import { Terminal } from "./terminal";
import { isShellTool } from "../../features/session/activity/tools";

test("[ADR-0059.D2] Confirmation lays out header, notes, actions and state with a neutral status dot", () => {
  const html = renderToStaticMarkup(<Confirmation aria-label="Pending permission"><ConfirmationHeader><ConfirmationTitle>Permission required</ConfirmationTitle></ConfirmationHeader><ConfirmationNote>Preview incomplete</ConfirmationNote><ConfirmationActions id="permission-actions"><ConfirmationState id="permission-state">Waiting</ConfirmationState></ConfirmationActions></Confirmation>);
  expect(html).toContain('aria-label="Pending permission"');
  expect(html).toContain("Permission required");
  expect(html).toContain('id="permission-actions"');
  expect(html).toContain('id="permission-state"');
  expect(html).toContain("bg-warning");
});

test("[ADR-0073.D4] Context ring is high contrast and exposes used and total tokens", () => {
  const html = renderToStaticMarkup(<ContextUsage used={500} size={200} format={(n) => String(n)} />);
  expect(html).toContain("Context 500 / 200");
  expect(html).toContain('aria-valuenow="200"');
  expect(html).toContain('data-ratio="1"');
  expect(html).toContain("stroke-warning");
  expect(html).toContain("stroke-foreground/25");
  expect(html).not.toContain("stroke-muted");
  expect(html).not.toContain("title=");
});

test("[ADR-0073.D4] Context ring says usage is unknown before the agent reports", () => {
  expect(renderToStaticMarkup(<ContextUsage used={0} size={0} format={(n) => String(n)} />)).toContain("Context usage not reported yet");
});

test("[ADR-0073.D1] Reasoning shimmers while streaming and reads Thought for Ns after", () => {
  const live = renderToStaticMarkup(<Reasoning streaming seconds={null}>{"thinking"}</Reasoning>);
  expect(live).toContain("Thinking...");
  expect(live).toContain("shimmer");
  const done = renderToStaticMarkup(<Reasoning streaming={false} seconds={7}>{"thinking"}</Reasoning>);
  expect(done).toContain("Thought for 7s");
  expect(done).not.toContain("shimmer");
});

test("[ADR-0073.D2] Terminal shows the command, running state and a copy button", () => {
  const html = renderToStaticMarkup(<Terminal command="bun test" output="ok" running />);
  expect(html).toContain("bun test");
  expect(html).toContain('aria-label="Running"');
  expect(html).toContain('aria-label="Copy output"');
  expect(isShellTool("Bash")).toBe(true);
  expect(isShellTool("Read")).toBe(false);
});

test("[ADR-0073.D3] Suggestions render chips that depend on changes and failure", () => {
  const html = renderToStaticMarkup(<Suggestions>{followUpSuggestions({ failed: false, changedFiles: 2 }).map((t) => <Suggestion key={t} suggestion={t} onSelect={() => {}} />)}</Suggestions>);
  expect(html).toContain("Run the tests");
  expect(followUpSuggestions({ failed: true, changedFiles: 0 })).toContain("Explain what went wrong");
});
