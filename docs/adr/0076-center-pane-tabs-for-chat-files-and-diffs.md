---
adr: ADR-0076
decisions:
  D1:
    title: The center pane has a tab strip where each open chat session is a tab, switchable by click and keyboard, and closing a tab does not delete the session
    state: accepted
    paths: ["src/features/tabs/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Opening a file preview from the file tree or a chat reference opens it as a center-pane tab instead of in the right panel
    state: accepted
    paths: ["src/features/tabs/**", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: A file tab is editable and saves to disk, shows a dirty indicator, and warns before overwriting a file that changed on disk
    state: accepted
    paths: ["src/features/tabs/**", "src/features/files/api.ts", "src-tauri/src/workspace/files.rs", "src-tauri/src/workspace/mod.rs"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: A file tab can toggle to a git diff against HEAD, and an agent edit can open its diff as a tab
    state: accepted
    paths: ["src/features/tabs/**", "src/features/session/ChangedFiles.tsx", "src/features/files/api.ts", "src-tauri/src/workspace/files.rs", "src-tauri/src/workspace/mod.rs"]
    protected: false
    use_cases: []
    supersedes: []
  D5:
    title: Open tabs are remembered across restarts, a background chat tab shows its status dot (running, needs approval, failed), and tabs beyond the visible width are reachable from an overflow menu
    state: accepted
    paths: ["src/features/tabs/**"]
    protected: false
    use_cases: []
    supersedes: []
  D6:
    title: The tab strip has a + button that starts a new session (always asking which project, even when there is only one), and the sidebar no longer has a New session row under each project
    state: accepted
    paths: ["src/features/tabs/**", "src/components/layout/ProjectTree.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D7:
    title: The file editor and diff highlight syntax by file type in both themes, and unknown types stay plain text
    state: accepted
    paths: ["src/features/tabs/**", "src/styles/globals.css"]
    protected: false
    use_cases: []
    supersedes: []
  D8:
    title: An unsaved new-session draft shows as an active "New session" tab, closing it discards the draft, and it becomes the session's tab once the session is created
    state: accepted
    paths: ["src/features/tabs/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0076: Center-pane tabs for chat, files and diffs

## Context
Chat lives in the center pane, but file preview lives in the right panel. The preview is read-only (editing means opening VS Code), there is no git diff, and the right panel is narrow. The sidebar also fills up with sessions. ADR-0068 and ADR-0074 already made the right panel a tab host for tools; documents (chats, files, diffs) belong in one larger place.

## Decision
D1: A tab strip sits above the center pane. Each open session is a tab. The sidebar remains the session history and only opens tabs; closing a tab keeps the session. Shortcuts: `Cmd+1..9`, `Ctrl+Tab`, `Cmd+W`.
D2: File previews open as center tabs, not in the right panel. The right panel keeps tools (Terminal, SSH, GitHub, files tree).
D3: File tabs use CodeMirror 6 (already used by the composer, ADR-0054). `Cmd+S` writes the file through a Rust command that rejects paths outside the project. A save over a newer on-disk version asks first. A file tab with unsaved edits is tinted with the warning color, its tooltip says "Unsaved changes. Press Cmd/Ctrl+S to save.", and closing it asks to discard.
D4: A file tab toggles Edit / Diff. Diff compares the working copy to HEAD with `@codemirror/merge`. When an agent edits a file, its card offers "Open diff".
D5: The list of open tabs is stored (localStorage) and restored; the active tab is whatever session the app opens. A chat in a background tab keeps running in the runner and shows its status dot. An overflow menu lists every tab.
D6: A + button sits next to the tabs. It always lists the projects first, even with one, so the user sees where the session starts; choosing one opens that project's draft. It is shown whenever a project exists, even with no tab open. This moves the entry point of ADR-0052.D1; the draft behavior there is unchanged. `Cmd/Ctrl+N` and the palette action still work.
D7: CodeMirror language packs cover TypeScript/JavaScript, JSON, CSS, HTML/XML, Markdown, Rust, Python, YAML, TOML and shell. Token colors are `--code-*` variables in `globals.css` with light and dark values.
D8: While a draft (ADR-0052.D1) is open, the strip shows an italic "New session" tab, selected, with a close button that discards the draft and returns to the last tab. When the first prompt creates the session, the draft tab is replaced by that session's normal tab.

## Suggested order
Each step ships as its own PR; steps 1–5 were built together in the first PR, with D6–D8 added in review.
1. D1 — tab strip, chat sessions as tabs (the architectural change).
2. D2 — file previews as tabs.
3. D3 — editable file tabs with save.
4. D4 — git diff and agent-edit diffs.
5. D5 — persistence, status dot, overflow. (Persistence of step 1 may land early if restarts feel broken.)
6. D6 — + button to start a session from the strip (moved out of the sidebar).
7. D7 — syntax highlighting in the editor and diff.
8. D8 — visible draft tab.
9. Later, optional: split view (chat beside a file), and a marker for files that are saved but not committed in git.

## Consequences
The center pane gains a tab model that the right panel does not share, so there are two tab systems until a shared component is extracted. Writing files from the UI needs path validation and conflict handling in Rust. Opening a file hands it to the center pane; the right panel keeps its own legacy file tabs only when no center opener is given. The sidebar loses its per-project New session row. Tests must prove: closing a tab keeps its session, the + menu lists projects, a draft shows as a tab, a background chat keeps receiving events, a save writes the expected bytes, and an out-of-project path is rejected.
