---
adr: ADR-0052
decisions:
  D1:
    title: "New session" opens an unsaved draft; the session is created only when the user types or sends a prompt
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx", "src/features/session/api.ts", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: ["TREE-3"]
    supersedes: []
  D2:
    title: Every warning or status mark in the sidebar has a visible, keyboard-reachable tooltip and an accessible name
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx", "src/components/layout/Shell.tsx"]
    protected: false
    use_cases: ["TREE-2"]
    supersedes: []
  D6:
    title: Unsaved session drafts accept picker and dropped attachments without creating a session; attachments survive draft materialization and navigation while validation is pending
    state: accepted
    paths: ["src/App.tsx", "src/features/session/ChatView.tsx", "src/features/session/attachments.ts", "src/features/session/api.ts"]
    protected: false
    use_cases: ["TREE-3"]
    supersedes: []
  D4:
    title: The sidebar footer keeps the team list as compact rows under a Teams header, and moves the actions below it as one bar: a labeled Settings button on the left, and Help and Collapse icon buttons on the right
    state: accepted
    paths: ["src/App.tsx", "src/components/layout/Shell.tsx"]
    protected: false
    use_cases: ["TREE-5", "TREE-6"]
    supersedes: []
  D5:
    title: Session status dots tell running, planning, needs-review, failed, done and idle apart by color, and a running session's dot is animated
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx"]
    protected: false
    use_cases: ["TREE-18"]
    supersedes: []
  D3:
    title: This ADR is the home for sidebar behavior; new sidebar requests amend it instead of adding a new ADR
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx", "src/components/layout/Shell.tsx"]
    protected: false
    use_cases: ["TREE-1", "TREE-2", "TREE-3", "TREE-4", "TREE-5"]
    supersedes: []
  D7:
    title: The project tree looks like a native list, with folder icons, no tree lines, roomier rounded rows and the session status at the right
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx"]
    protected: false
    use_cases: ["TREE-19"]
    supersedes: []
    amends: [ADR-0052.D5]
  D8:
    title: A project lists its 5 most recent sessions behind Show more, and a collapsible Recents group lists the latest sessions across projects
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx"]
    protected: false
    use_cases: ["TREE-20"]
    supersedes: []
  D9:
    title: A session row shows badges for the pull requests tracked for that session
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx", "src-tauri/src/project/mod.rs", "src/features/project/api.ts"]
    protected: false
    use_cases: ["TREE-21"]
    supersedes: []
---

# ADR-0052: Sidebar

## Context

ADR-0027.D1 specifies the sidebar project tree in one line each for browsing, adding a project, creating a session, search and navigation. Two problems showed up in use:

1. Clicking "New session" under a project calls `createSession` at once. A row appears in the sidebar and a record is stored even if the user types nothing, so abandoned clicks leave empty "New session" rows behind.
2. A project that is not a git repository shows a warning triangle with no visible explanation. The mark has a native `title`, but that does not reliably appear in the desktop webview, and it cannot be reached from the keyboard. Users cannot tell what the triangle means.

3. The bottom of the sidebar is messy. It stacks a "Teams" label, one bold button per team, "Manage teams", "Settings ⌘,", "Collapse ⌘B" and, in a second footer under a gap, "Help". Only two rows have icons, the rows are bold full-width text, and the list grows with every team. It competes with the project tree for attention.

Sidebar requests will keep coming, so the sidebar needs one ADR that later requests extend.

## Decision

D1: "New session" does not create a session. It opens an unsaved draft for that project: the chat view is shown with an empty composer, and nothing is written to the database or the event log. The session is created, with the project's defaults applied as today, at the first of these:

- the user types any character in the composer, or
- the user sends a prompt (including a prompt started from a GitHub item, which already creates its session on send).

Rules:

- At most one draft exists per project. Clicking "New session" again, or using the "New session" palette action, reuses the open draft instead of making another.
- Opening any other session, project or view discards a draft that is still empty. Nothing is saved and no row is left.
- A draft is not restored after a restart.
- While a draft is open, the sidebar may show a transient "New session" row marked as a draft. It is not counted in the project's session total and has no archive or delete actions.
- Creation happens once. If typing and send race, the second waits for the first and reuses its session.
- If creation fails, the typed text stays in the composer, an error is shown, and the next keystroke or send retries.

This narrows ADR-0027.D1 `TREE-3`: "initiates a session" becomes "opens a draft that becomes a session on first input".

D6: An unsaved draft accepts attachments through the native file picker and drag-and-drop before any text is entered. The composer retains accepted attachments as draft state without creating a session; picking or dropping files does not count as typing or sending. Reuse ADR-0048.D1 for attachment validation and ADR-0048.D2 for removable chips and composing attachment marker lines only on send. If typing or sending materializes the draft as a session, its attachments remain attached to that same draft/session. If navigation or project switching occurs while attachment validation is pending, the pending operation must not lose the draft's attachments: preserve them with the draft or resulting session rather than dropping them. This decision extends TREE-3; it does not change D1's session-creation triggers.

D2: A warning or status mark in the sidebar (the "not a git repository" triangle today, any later one) must:

- show its explanation in the shared tooltip component on hover and on keyboard focus, not only in a native `title`,
- carry the same text as its `aria-label`, so meaning never depends on color or shape alone,
- sit on a focusable element that is not nested inside another interactive control in a way that blocks its focus.

The "not a git repository" tooltip reads: "Not a git repository. Worktree isolation is unavailable for this project." The mark appears in the collapsed rail too, with the same tooltip.

D4: The footer is one element with a top border and two parts.

Teams list (kept):
- A "Teams" header in small muted text. At its right end is a "Manage teams" icon button, which replaces the "Manage teams" text row. It uses the `Users` icon, not a gear, so it is not mistaken for Settings.
- One compact row per team (28px high, regular weight, truncated with the full name in a tooltip). Clicking a row opens that team in Settings, as today.
- The default orchestrator team is marked with a small dot or check and an `aria-label` saying "default". Rows have a visible hover and keyboard focus state.
- The list shows at most 4 rows and scrolls inside the footer after that, so the project tree keeps its space.

Action bar (one row under the list):
- Left: a Settings button with the `Settings2` icon and the text "Settings" (not icon only). Its tooltip shows the shortcut (`⌘,`) and it has the normal accessible name.
- Right: two icon-only buttons, Help (`CircleHelp` icon, opens a menu with "Keyboard shortcuts") and Collapse (`PanelLeft` icon, `⌘B`). Each has a tooltip with its name and shortcut (D2 rules) and an `aria-label`.
- Help is no longer a separate footer under a gap.

In the collapsed rail the team list is hidden, Settings becomes icon-only, and the three buttons stack vertically (Settings, Help, Collapse). This narrows ADR-0027.D1 `TREE-5` (the "Manage teams" and Settings text rows become icon buttons).

D5: Each session row's status mark is distinct, so a user can see which chats have an agent working or finished. Before, running and planning were grey and only needs-review (amber) and failed (red) stood out.

- running: green dot, pulsing, with a soft glow ring.
- planning: primary-color dot.
- needs-review / needs-approval: amber dot. failed: red dot.
- done: green check. idle: hollow grey dot.
- The mark keeps the D2 tooltip and `aria-label` (the state word), so color is never the only signal. Under `prefers-reduced-motion` the pulse is off.

This narrows ADR-0016.D2's glyph colors. Main chat live activity and Stop live in ADR-0053.

D3: The sidebar covers the project tree, project and session rows with their status glyphs, "New session", add project, search entry, team and settings links in the footer, and the collapsed icon rail. A request that changes any of these amends this ADR with a new decision, or a change to an existing one, and adds its use case to `TREE-*`. It does not create another ADR, unless it changes something outside this list. Window geometry and panel resizing stay with ADR-0027.D2, and the status bar with ADR-0051.

D7: The expanded project tree is drawn as a plain native list.

- A project row has a folder icon (open or closed) instead of a chevron.
- Session titles are indented to line up with the project name. There is no vertical tree line.
- Rows are 32px high with rounded corners. Hover and the active session use the same soft background.
- The D5 status mark moves to the right end of the row. Idle sessions show no mark. This amends D5, which gave idle a hollow dot; the other states keep their color, tooltip and accessible name. The collapsed rail is unchanged.
- The session's age is shown only while the row is hovered or has keyboard focus.

D8: Long lists stay short.

- A project, and the Unassigned group, lists its 5 most recently active sessions, plus the active session if it is older. "Show more" lists the rest and becomes "Show less".
- While sessions are hidden, "Show more" carries a status mark for the most urgent hidden state: failed, then needs-approval, running, planning.
- A search lists every match.
- "Recents" is a group under the projects, closed by default. Open, it lists the 5 most recently active sessions that are not archived, from the projects currently shown and from Unassigned.

D9: A session row shows the pull requests tracked for it under ADR-0081.D1: the number of open ones in green and of merged ones in purple. Each badge has a tooltip and accessible name listing the pull request numbers. A session with none shows nothing. The data is what BentoBox has already stored; the sidebar makes no GitHub call.

## Open Questions

- Whether an empty session already stored by an earlier version is removed on startup, or only on request.
- Whether Help should also link to docs.
- Whether the draft is created on the first keystroke or only on the first non-blank character. The default here is any character.

## Consequences

Abandoned "New session" clicks no longer leave rows or records. Session creation moves from the sidebar click to the composer, so the composer needs a draft state that holds a project but no session id; chat code that assumes a session id must handle that. Tests must prove that clicking "New session" calls no `createSession`, that the first input and a send each call it once, that a second click reuses the draft, that the footer lists the same teams, caps the list at 4 rows, marks the default team, and shows Manage teams, Help and Collapse as icon buttons with tooltips, and Settings as an icon with a text label, and that the triangle's tooltip text appears on hover and on focus and matches its `aria-label`.
