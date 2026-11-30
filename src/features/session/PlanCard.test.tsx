import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  PlanCard,
  showsPlanCard,
} from "./PlanCard";
import type { Plan, PlanTask } from "./types";

const pixelWidth =
  /(?:width\s*:\s*[^,;}]*\b\d+(?:\.\d+)?px|(?:min-|max-)?w-\[[^\]]*\b\d+(?:\.\d+)?px[^\]]*\]|\[(?:width|min-width|max-width):[^\]]*\b\d+(?:\.\d+)?px[^\]]*\])/;

function makeTask(overrides: Partial<PlanTask> = {}): PlanTask {
  return {
    id: "task-1",
    title: "Scaffold module",
    team: "core",
    harness: "omp",
    worktree: true,
    files: ["src/index.ts"],
    dependencies: [],
    estimated_tokens: 1200,
    status: "queued",
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    session_id: 1,
    revision: 3,
    phase: "Plan",
    approved: false,
    estimated_tokens: 4200,
    tasks_started: false,
    tasks: [makeTask()],
    ...overrides,
  };
}


describe("[ADR-0016.D3] plan approval card", () => {
  test("Approve handler is bound to the displayed revision", async () => {
    const plan = makePlan({ revision: 9 });
    const captured: { revision: number | null } = { revision: null };
    GlobalRegistrator.register({ url: "http://localhost/" });
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<PlanCard plan={plan} onApprove={(rev) => { captured.revision = rev; }} />); });
      const button = container.querySelector<HTMLButtonElement>("#approve");
      expect(button).not.toBeNull();
      await act(async () => { button!.click(); });
      expect(captured.revision).toBe(9);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      await GlobalRegistrator.unregister();
    }

    const html = renderToStaticMarkup(
      <PlanCard plan={plan} onApprove={() => {}} />
    );
    expect(html).toContain('data-revision="9"');
  });

  test("unknown estimate renders unknown not 0 (both total and per task)", () => {
    const plan = makePlan({
      estimated_tokens: null,
      tasks: [
        makeTask({ id: "t1", estimated_tokens: null, title: "Task 1" }),
        makeTask({ id: "t2", estimated_tokens: null, title: "Task 2" }),
      ],
    });

    const html = renderToStaticMarkup(
      <PlanCard plan={plan} onApprove={() => {}} />
    );

    expect(html).toContain("est. unknown tokens");
    expect(html).toContain('est. <span class="text-foreground">unknown</span> tokens');
    expect(html).not.toMatch(/est\.\s*<span[^>]*>0<\/span>\s*tokens/);
    expect(html).not.toContain("0 tokens");
  });

  test("renders real estimate values when tokens are known", () => {
    const plan = makePlan({
      estimated_tokens: 50000,
      tasks: [
        makeTask({ id: "t1", estimated_tokens: 25000 }),
      ],
    });

    const html = renderToStaticMarkup(
      <PlanCard plan={plan} onApprove={() => {}} />
    );

    expect(html).toContain("50,000");
    expect(html).toContain("25,000");
  });

  test("maps dependencies to displayed task numbers with after #n", () => {
    const plan = makePlan({
      tasks: [
        makeTask({ id: "setup-db", title: "Setup database", dependencies: [] }),
        makeTask({ id: "build-api", title: "Build API", dependencies: ["setup-db"] }),
        makeTask({
          id: "build-ui",
          title: "Build UI",
          dependencies: ["setup-db", "build-api"],
        }),
      ],
    });

    const html = renderToStaticMarkup(
      <PlanCard plan={plan} onApprove={() => {}} />
    );

    expect(html).toContain("after #1");
    expect(html).toContain("after #1, after #2");
    expect(html).not.toContain("after #setup-db");
    expect(html).not.toContain("after #build-api");
  });

  test("[ADR-0038.D4] Revise button and feedback are available", () => {
    const html = renderToStaticMarkup(<PlanCard plan={makePlan()} onApprove={() => {}} />);
    expect(html).toContain("Revise");
    expect(html).not.toMatch(/<button[^>]*\bdisabled=""[^>]*>Revise<\/button>/);
    expect(html).not.toMatch(/<textarea[^>]*\sdisabled(?:=""|>|\s)/);
  });

  test("Approve & build is enabled only when plan.phase is Plan and not approved", () => {
    const enabledPlan = makePlan({ phase: "Plan", approved: false });
    const enabledHtml = renderToStaticMarkup(<PlanCard plan={enabledPlan} onApprove={() => {}} />);
    expect(enabledHtml).not.toMatch(/<button[^>]*\bdisabled=""[^>]*>Approve &amp; build<\/button>/);

    const approvedPlan = makePlan({ phase: "Plan", approved: true });
    const approvedHtml = renderToStaticMarkup(<PlanCard plan={approvedPlan} onApprove={() => {}} />);
    expect(approvedHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Approve &amp; build<\/button>/);

    const approvePhasePlan = makePlan({ phase: "Approve", approved: false });
    const approvePhaseHtml = renderToStaticMarkup(<PlanCard plan={approvePhasePlan} onApprove={() => {}} />);
    expect(approvePhaseHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Approve &amp; build<\/button>/);

    const busyPlan = makePlan({ phase: "Plan", approved: false });
    const busyHtml = renderToStaticMarkup(<PlanCard plan={busyPlan} busy onApprove={() => {}} />);
    expect(busyHtml).toMatch(/<button[^>]*\bdisabled=""[^>]*>Approve &amp; build<\/button>/);
  });

  test("[ADR-0028.D3] approved plan with unstarted tasks allows retry start without reapproving", async () => {
    const approvedUnstartedPlan = makePlan({ phase: "Approve", approved: true, tasks_started: false, revision: 4 });
    const html = renderToStaticMarkup(<PlanCard plan={approvedUnstartedPlan} onApprove={() => {}} />);
    expect(html).not.toMatch(/<button[^>]*\bdisabled=""[^>]*>(?:Start build|Approve &amp; build)<\/button>/);

    const captured: { revision: number | null } = { revision: null };
    GlobalRegistrator.register({ url: "http://localhost/" });
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<PlanCard plan={approvedUnstartedPlan} onApprove={(rev) => { captured.revision = rev; }} />); });
      const button = container.querySelector<HTMLButtonElement>("#approve");
      expect(button).not.toBeNull();
      await act(async () => { button!.click(); });
      expect(captured.revision).toBe(4);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      await GlobalRegistrator.unregister();
    }
  });

  test("[ADR-0018.D1] showsPlanCard only for multi-task plans in Plan or Approve", () => {
    const tasks = [makeTask(), makeTask({ id: "task-2" })];
    expect(showsPlanCard(null)).toBe(false);
    expect(showsPlanCard(undefined)).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Plan" }))).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Plan", tasks }))).toBe(true);
    expect(showsPlanCard(makePlan({ phase: "Approve", tasks }))).toBe(true);
    expect(showsPlanCard(makePlan({ phase: "Build" }))).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Review" }))).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Rejected" }))).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Cancelled" }))).toBe(false);
    expect(showsPlanCard(makePlan({ phase: "Closed" }))).toBe(false);
  });


  test("source code follows design typography and colour rules", async () => {
    const source = await readFile(new URL("./PlanCard.tsx", import.meta.url), "utf8");

    expect(source).not.toMatch(/#[\da-f]{3,8}\b/i);
    expect(source).not.toContain("style={{");
    expect(pixelWidth.test(source)).toBe(false);
    expect(source).not.toMatch(/\bfont-(?:bold|semibold)\b/);
    expect(source).not.toMatch(/text-\[11px\]/);
    const monoElements = [...source.matchAll(/<([\w.]+)\b[^>]*className="[^"]*\bfont-mono\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)];
    expect(source.match(/\bfont-mono\b/g)?.length ?? 0).toBe(monoElements.length);
    expect(monoElements.map((match) => match[2].trim())).toEqual(['{task.files.join(", ")}']);
    expect(source).not.toMatch(/<span\b[^>]*className="[^"]*\btext-(?:warning|success|destructive|danger)\b/);
    expect(source).not.toMatch(/<b\b|<strong\b/);
    expect(source).toContain("/** @adr ADR-0016.D3 */");
  });
});
