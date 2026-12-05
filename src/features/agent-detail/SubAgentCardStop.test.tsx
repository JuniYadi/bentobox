import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SubAgentCard } from "./SubAgentCard";
import type { PlanTask } from "../session/types";

const task = { id: "t1", title: "Research", team: "dev", harness: "claude", status: "running" } as unknown as PlanTask;
const render = (status: string, onStop?: () => void) => renderToStaticMarkup(<SubAgentCard task={{ ...task, status } as PlanTask} events={[]} onOpen={() => {}} onStop={onStop} />);

describe("[ADR-0053.D1] sub-agent card stop control", () => {
  test("running card shows Stop with a pulsing dot; finished cards do not", () => {
    const running = render("running", () => {});
    expect(running).toContain(">Stop<");
    expect(running).toContain("animate-pulse");
    expect(render("completed", () => {})).not.toContain(">Stop<");
    expect(render("running")).not.toContain(">Stop<");
  });

  test("a cancelled card is amber, not grey", () => {
    const html = render("cancelled", () => {});
    expect(html).toContain("bg-warning");
    expect(html).not.toContain("bg-muted-foreground");
  });
});
