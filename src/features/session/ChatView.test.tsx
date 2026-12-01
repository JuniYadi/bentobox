import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../../components/ui/tooltip";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import { Chat } from "./ChatView";

test("[ADR-0026.D1] all choices for an in-flight permission are disabled", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", allow_always: true }, created_at: "2026-11-28" }];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} permissionsInFlight={new Set(["1:t1:r1"])} /></TooltipProvider>);
  for (const label of ["Deny", "Allow", "Always allow"]) expect(html).toMatch(new RegExp(`<button[^>]*disabled[^>]*>${label}</button>`));
});

test("[ADR-0026.D1] an undelivered queued message is visible in chat", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "failed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "undelivered_message", payload: { plan_task_id: "t1", text: "Please continue" }, created_at: "2026-11-28" }];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html).toMatch(/role="alert"[^>]*>.*Message not delivered:.*Please continue/s);
});

test("[ADR-0026.D1] a queued message is visible in chat as pending", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "queued_message", payload: { plan_task_id: "t1", text: "Pending steer" }, created_at: "2026-11-28" }];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html).toContain("Pending steer");
  expect(html).toContain('data-chat-role="user"');
  expect(html).toContain('data-pending="true"');
});

test("[ADR-0026.D1] a queued message resolves and does not duplicate when user_message arrives", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "queued_message", payload: { plan_task_id: "t1", text: "Steer prompt", message_id: "msg-1" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Steer prompt", message_id: "msg-1" }, created_at: "2026-11-28" },
  ];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html).not.toContain('data-pending="true"');
  const userMatches = html.match(/data-chat-role="user"/g);
  expect(userMatches?.length).toBe(1);
});

test("[ADR-0028.D2] chat enables orchestrator revision", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const };
  const plan = { session_id: 1, revision: 1, phase: "Plan" as const, approved: false, estimated_tokens: null, tasks_started: false, tasks: [task, { ...task, id: "t2" }] };
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html).not.toContain("Orchestrator revision is not available");
  expect(html).not.toMatch(/<button[^>]*id="revise"[^>]*disabled/);
  expect(html).not.toContain("orchestrator · editable");
});

test("[ADR-0028.D1] pending plan fetch shows a loading state without inventing a phase", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const render = (planLoading: boolean) => renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={null} planLoading={planLoading} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Inspect" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" /></TooltipProvider>);
  const pending = render(true);
  expect(pending).toContain('aria-label="Loading plan"');
  expect(pending).not.toContain("Awaiting approval");
  expect(pending).toMatch(/<button[^>]*disabled[^>]*aria-label="Send"/);
  expect(render(false)).not.toContain('aria-label="Loading plan"');
});
