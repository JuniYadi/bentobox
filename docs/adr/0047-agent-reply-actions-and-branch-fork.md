---
adr: ADR-0047
decisions:
  D1:
    title: Copy an agent's last reply from its rail row and from any chat reply
    state: accepted
    paths: ["src/features/session/**"]
    protected: false
    use_cases: []
  D2:
    title: Start a new session whose first task branches from the tip of the branch an agent worked on
    state: accepted
    paths: ["src/features/session/**", "src-tauri/src/session/**", "src-tauri/src/workspace/**"]
    protected: false
    use_cases: []
---

# ADR-0047: Agent reply actions and starting from an agent's branch

Approved by the owner on 2026-12-04 together with the acceptance of ADR-0046.D1/D2, as the continuation of the active-agent rail.

## Context

ADR-0046.D1 shrank the floating rail to the agents that are running or queued and gave each row its branch and an open pull-request link. Two follow-ups were still missing from that surface:

- Nothing in the app copies an agent reply. Code blocks copy their own source (`src/components/markdown/Markdown.tsx`, ADR-0034.D2), but a reply as a whole could only be selected by hand.
- Nothing starts independent work from the tree an agent produced. The handoff modal (ADR-0038.D5) targets a *completed* task and refuses uncommitted work, and a new session always starts from the repository's current `HEAD`; there was no way to say "continue from this agent's branch".

## Decision

D1: **Copy an agent's last reply.** Each rail row gets a Copy action that copies that agent's most recent `agent_message` text to the clipboard, and each assistant reply in the chat gets a Copy action next to it. When the clipboard is unavailable the control reports `Copy unavailable` and changes nothing else. Copying is client-side only: no event is written, no backend command is added.

D2: **Start a new session from an agent's branch.** A rail row gets a New session action that:

- resolves the branch the agent worked on — its managed worktree branch `bentobox/<task_id>` when the task ran in a worktree, else the branch checked out in the session workspace;
- resolves that branch's tip commit and refuses when the branch is gone or the project is not a Git repository;
- creates a new session in the same project with a single queued task whose `worktree` is `true` and whose `base_branch` is that commit, so the runner creates `bentobox/<new task>` from the agent's tree rather than from `HEAD`;
- writes the envelope `Branch: <branch> @ <short sha>` followed by the composer's prompt (or a fixed continuation sentence when the composer is empty) as the task's first turn;
- records a `session_forked` event naming the branch, the commit and the source session and task, which is what the new session's composer reads to show `Based on <branch> @ <short sha>`;
- approves and starts the plan, then the UI switches to the new session.

The action is backend-owned: the client sends only the source session, the task id and the prompt, and the backend reads the plan, the branch and the commit itself (the same trust boundary as ADR-0038.D5). Committed history is what forks; uncommitted changes in the agent's worktree are **not** copied. The result reports `uncommitted` so the UI states that explicitly instead of implying a snapshot.

## Consequences

- The rail answers "what is running, where, is there a PR, and how do I continue from it" without opening another panel.
- Forking is a new session, not a mutation of the source: the source plan, events and worktrees are untouched, so a fork can be repeated and discarded independently.
- A fork whose source branch is later deleted still owns its own branch and worktree, because the new task records a commit baseline at creation.
- Tests must prove: the rail exposes Copy and New session only for listed agents; a fork records the source branch tip as `base_branch` with `worktree: true`; the envelope carries the branch and short commit; uncommitted work is reported instead of silently dropped; a non-Git project, a missing task and a missing branch are refused; and no fork mutates the source session.
