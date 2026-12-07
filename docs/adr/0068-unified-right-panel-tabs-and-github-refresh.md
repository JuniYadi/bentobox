---
adr: ADR-0068
decisions:
  D1:
    title: The right panel is one Chrome-style tab strip; GitHub list, issue, PR, Files and file previews are tabs of types from a registry, replacing the GitHub / Files menu and GitHub's own tab strip
    state: accepted
    paths: ["src/components/layout/RightPanel.tsx", "src/features/right-panel/**", "src/features/github/**", "src/features/files/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0041.D1"]
  D2:
    title: Tabs can be reordered by drag and drop, and a single click on a file opens a replaceable preview tab
    state: accepted
    paths: ["src/features/right-panel/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Tabs and their mounted content belong to the project, not the session, so switching session in the same project neither remounts nor refetches
    state: accepted
    paths: ["src/components/layout/RightPanel.tsx", "src/features/right-panel/**", "src/features/github/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0041.D3"]
  D4:
    title: GitHub lists and items are read through a stale-while-revalidate cache that refreshes automatically on tab activation, window focus and pending checks
    state: accepted
    paths: ["src/features/github/**", "src/features/right-panel/**"]
    protected: false
    use_cases: []
    supersedes: []
  D5:
    title: Every GitHub list and item tab has a refresh button and shortcut that forces a refetch, and shows how old its data is
    state: accepted
    paths: ["src/features/github/**"]
    protected: false
    use_cases: []
    supersedes: []
  D6:
    title: A Markdown file in a file tab renders as formatted text by default, with a small floating button to switch between preview and raw source
    state: accepted
    paths: ["src/features/files/**", "src/components/markdown/**"]
    protected: false
    use_cases: []
    supersedes: []
  D7:
    title: The file tree and open file previews update by themselves when the agent changes files, and a refresh button reloads a preview on demand
    state: accepted
    paths: ["src/features/files/**", "src/features/right-panel/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0068: Unified right-panel tabs and automatic GitHub refresh

## Context
The right panel has two tab systems. `RightPanel.tsx` has a fixed "GitHub | Files" menu, and inside GitHub `GitHubPanel.tsx` has its own tab strip (ADR-0041.D1). Files has no tabs, so it behaves unlike GitHub. ADR-0061.D1 and D3 promised a registry and reorderable tabs; neither exists, and `githubTabsReducer` has no move action.

Three more problems follow from this structure:
- `GitHubPanel` is mounted with `key={projectPath}:{sessionId}`, so changing session remounts it and re-runs settings, status and list requests every time. Open tabs are also stored per session (ADR-0041.D3), although issues and PRs belong to the project.
- An open issue or PR never updates. `refreshToken` is only bumped after an action done inside the panel (a merge, for example); the only visible refresh icon is on the error Retry button. Item tabs have no refresh at all.
- Loading shows a skeleton each time, because nothing is cached.

## Decision
D1: A tab is `{ id, type, params }`. One strip replaces the outer menu and GitHub's inner strip. Types come from a registry entry `{ type, icon, title(params), render, singleton? }`: `github-list`, `issue`, `pr`, `files`, `file` (path). A "+" button opens a type picker; a PR or issue link, a file path in chat, or a file in the tree opens or focuses a tab of that type. Tabs scroll horizontally, a "⌄" menu lists all of them, and a tab closes with ×, middle click or ⌘W. Later panels (Changes, Terminal, Usage) add one registry entry each, which delivers ADR-0061.D1 for the tab list; its auto-focus rules stay as written there. This supersedes the place of the GitHub tab strip in ADR-0041.D1 (it moves up one level); the item and list content is unchanged.

D2: Tabs reorder by drag and drop through a `move(from, to)` action in the tab reducer, with a drop indicator; the keyboard equivalent is Alt+←/→ on a focused tab. A single click on a file in the tree opens an italic preview tab that the next single click replaces; a double click or an edit pins it. This delivers the reorder part of ADR-0061.D3.

D3: The tab list, order and active tab are stored per project (`bentobox:rightpanel:tabs:{projectId}`), and the mounted tab content is keyed by project only. The `sessionId` is removed from the `key` and is passed as a prop, so a session-specific action such as "start a session from this PR" still works. Switching session inside one project keeps every tab mounted. Existing per-session GitHub tab storage is read once, merged into the project's list and then ignored. This supersedes ADR-0041.D3 (restore per session).

D4: Lists and items are read through a cache keyed by `(projectPath, kind, state, assigned, query)` for lists and `(projectPath, kind, number)` for items. A cached value renders at once with no skeleton, then is replaced by the revalidated value. It is revalidated automatically when:
- a tab becomes active and its data is older than 60 s;
- the window regains focus and the active tab's data is older than 60 s;
- a PR has pending checks: poll every 30 s while it is the active tab, and stop when the checks finish or the tab is hidden;
- a mutating action (merge, comment, close) completes: the affected item and every list that contains it are invalidated.
A background tab never polls. If a revalidation finds a different `updatedAt` while the user is editing in the tab, the new data is held and a "New activity · Reload" banner offers it, so content does not change under the pointer. The `gh status` check becomes one shared promise per app run. The single `refreshToken` counter is replaced by per-key invalidation. Errors on a background revalidation keep the cached data and show a small "Couldn't refresh" note, not the full error state.

D5: Every list and item tab header has a refresh button (with ⌘R when the panel is focused) that bypasses the 60 s age and forces a refetch of that tab. It spins while loading, as the Files tab does (ADR-0064), and the header shows "Updated 3 min ago", refreshed every minute. The existing error Retry button calls the same forced refetch.

D6: When a `file` tab shows a Markdown file (`.md`, `.markdown`, `.mdx`), it renders through the existing `Markdown` component as formatted text by default. A small icon button floats in the top-right corner of the content (over the scroll area, so it stays visible while scrolling) and switches between Preview and Raw. Raw is the current monospace view with line numbers (ADR-0067.D4). The button's label and tooltip name the mode it switches to ("Show raw" or "Show preview"), and it has `aria-pressed`. The choice is remembered per tab and survives switching tabs and a refresh; a new Markdown tab starts in preview. Non-Markdown files show no button. Links in the preview open through the existing link handler, relative links to files in the project open as file tabs (D1), and raw HTML in the file is not rendered.

D7: Today the tree reloads only when the Files tab becomes visible or when its refresh button is pressed, and an open preview is read once and never reloaded, so a file the agent rewrites stays stale until it is closed and reopened. Files and `file` tabs now follow the same stale-while-revalidate rule as D4, with these triggers:
- **Agent writes.** When the session's events include a `file_changed` event (the events ADR-0061.D2's Changes badge already reads), the changed path is invalidated: its `file` tab, if open, is re-read, and the tree reloads the folder that contains it (a created or deleted file appears or disappears). Events for a burst of writes are debounced by 500 ms into one reload per path.
- **Activation and focus.** A `file` tab or the tree becoming active, or the window regaining focus, reloads it when its data is older than 60 s, as in D4.
- **Turn end.** When a turn ends, the open previews and the expanded folders are revalidated once, which also catches edits made by a shell command that raised no `file_changed` event.
A reload keeps the cached text on screen and replaces it when the new text arrives, and it keeps the scroll position and, in Markdown (D6), the preview or raw mode. If the file was deleted, the tab stays open and shows "File no longer exists" with a Close action; if the new content is identical, nothing re-renders. A preview where the user has made an unsaved edit (ADR-0062) is not replaced; a "File changed on disk · Reload" banner offers the new text, as in D4.

Each `file` tab has a refresh button beside the D6 toggle, with ⌘R when it is focused, that re-reads that file at once regardless of age. It spins while loading, and a "Updated 3 min ago" tooltip shows the age. The tree's existing refresh button stays and now also reloads every open preview.

## Consequences
GitHub and Files share one tab UX and new panels cost one registry entry. Switching session stops refetching, and issues and PRs stay current without a click while the manual button covers the case where the user wants it now. The cost is a small cache module and a rewrite of the right-panel shell; the 60 s and 30 s intervals bound `gh` calls and can be tuned. Tabs are shared across a project's sessions, so a user cannot keep different GitHub tabs per session.

Tests must prove:
- the registry renders tabs from saved order and falls back when a saved type no longer exists; "+" opens the picker and a singleton type focuses its existing tab;
- drag and Alt+arrow reorder persist; a single click on a file replaces the preview tab and a double click pins it;
- changing session in the same project keeps tabs mounted and issues no GitHub request; changing project loads that project's tabs; legacy per-session storage migrates once;
- a cached list shows with no skeleton; activation or focus after more than 60 s refetches, and before 60 s does not; pending checks poll at 30 s only on the active tab; a background tab never polls;
- a completed mutation invalidates its item and the lists; a changed `updatedAt` during editing shows the banner and does not replace the content; a failed background refresh keeps the cached data;
- the refresh button and ⌘R force a refetch regardless of age, show the spinner and update "Updated … ago";
- a Markdown file opens in preview, the floating button toggles to raw and back with the right label and `aria-pressed`, the mode is kept per tab, a non-Markdown file shows no button, and raw HTML in a Markdown file is not rendered;
- a `file_changed` event reloads the open preview of that path and the tree folder that contains it, and a burst of events causes one reload; a created or deleted file appears or disappears in the tree;
- a turn end revalidates open previews once; activation or focus reloads only when older than 60 s;
- a reload keeps scroll position and the Markdown mode, skips a re-render when the text is identical, shows "File no longer exists" for a deleted file, and shows the banner instead of replacing text with an unsaved edit;
- the file refresh button and ⌘R re-read at once, and the tree refresh button also reloads open previews.

Build order: D3 and D4 with D5 first (cache, project key, refresh button; this fixes the visible bugs and can ship alone). D7 can ship right after as a small change to the current Files panel, because it needs only the cache and the `file_changed` events. Then D1, then D2, then D6 (it needs the `file` tab from D1).
