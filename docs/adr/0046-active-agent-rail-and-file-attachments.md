---
adr: ADR-0046
decisions:
  D1:
    title: The floating agent rail lists only running or queued agents, each with status, elapsed time, branch and an open pull-request link
    state: accepted
    paths: ["src/features/session/AgentRail.tsx", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: The composer attaches local files by native picker, written into the prompt as marker lines the agent reads by path
    state: superseded
    superseded_by: ADR-0048.D1
    paths: ["src/features/session/attachments.ts", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0046: Active-agent rail and file attachments

## Context

ADR-0044.D1 gave the chat a rail of `Running`, `Main` and a collapsed `Previous` list. With several finished agents it grows tall and mostly lists agents that no longer matter, and it gives no branch or pull-request context. The composer also had no way to hand the agent a file.

## Decision

D1: The rail shows only agents whose status is `running` or `queued` (once the plan has started). Finished, failed, cancelled and stopped agents disappear from it; their history stays in the Activity rows and agent detail. When no agent is active the rail is not rendered and the chat column does not reserve space for it. Each row shows the title, harness/model, status, elapsed time and Stop, plus the branch the agent works on (its worktree branch, else the repository's current branch). If an open pull request has that branch as its head, a `PR #n` link opens it in the browser. Branch and PR lookups are best effort and refresh every 30 seconds; a failure omits the field and never blocks the rail. This supersedes the rail layout in ADR-0044.D1; the composer chip is unchanged.

D2: The composer has an `Attach files` button that opens the native multi-file picker restricted to images and documents (`attachments.ts` owns the extension list); code, archives and other binaries are not selectable. It appends one `[attached: <absolute path>]` line per file to the prompt text. The user can edit or delete the lines like any text; duplicates are skipped. The agent reads the files itself through its own tools, so no file content is copied or uploaded and no backend or ACP change is needed.

Superseded by ADR-0048.D1/D2, which harden the allow-list and move the marker lines out of the prompt text.

## Consequences

- The rail stays short and answers "what is running, where, and is there a PR".
- Attachments are path references: a file the agent cannot read (outside its sandbox) is not attached in any stronger sense.
- Image or binary content blocks over ACP are not part of this decision.
