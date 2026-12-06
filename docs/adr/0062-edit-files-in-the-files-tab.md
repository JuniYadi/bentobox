---
adr: ADR-0062
decisions:
  D1:
    title: A file opened in the Files tab can be switched to edit mode, edited in CodeMirror and saved with an explicit Save, so small fixes do not need an external editor
    state: proposed
    paths: ["src/features/files/**", "src-tauri/src/workspace/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Saving writes only an existing regular UTF-8 text file inside the validated root, atomically, and refuses to overwrite a file that changed on disk since it was loaded
    state: proposed
    paths: ["src-tauri/src/workspace/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Editing is blocked while the session's agent is running, and unsaved edits are never discarded silently
    state: proposed
    paths: ["src/features/files/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0062: Edit files in the Files tab

## Context

ADR-0060 gives the right panel a read-only Files tab with a preview. It deliberately excluded writes ("Non-goals: editing files ... Those need their own decision (and a permission story) later"). Users who spot a typo or want to tweak a config still have to leave BentoBox for another editor. The app already ships CodeMirror for the composer (ADR-0054), so a code editor is available without a new dependency family.

Editing is the first write path in the Files tab, and an agent may be writing the same files, so the decision is mostly about safety, not about the editor widget.

Non-goals: creating, renaming, deleting or moving files and folders; git operations (stage, commit, discard); language servers, autocomplete or formatting; multi-file tabs; binary or very large files.

## Decision

D1: Edit mode in the Files tab.
- The preview gets an **Edit** button. It is off by default, so browsing stays read-only exactly as in ADR-0060.D1.
- Edit mode replaces the preview with a CodeMirror editor (syntax highlighting by file extension, line numbers, search), with **Save** (⌘S / Ctrl+S) and **Discard** buttons and a "modified" dot on the file name and on the tree row.
- Only text files under 1 MiB are editable. Larger, truncated-preview and binary files stay read-only and say why.
- Save writes through a new Tauri command `write_file(root, rel_path, content, expected_hash)`. There is no autosave.

D2: Safe writes.
- The path goes through the same validation as ADR-0060.D3 (registered project root or managed worktree, relative, canonicalized, no escape, symlinks not followed). Only an **existing regular file** can be written; creating files is out of scope.
- `read_file_preview` returns a content hash (SHA-256 of the bytes read) and `write_file` takes it as `expected_hash`. If the file on disk no longer hashes to that value, the write fails with "File changed on disk" and writes nothing. The UI then offers **Reload** (drop my edits), **Overwrite** (explicit second click) or **Keep editing**.
- The write is atomic: a temp file in the same directory, flushed, then renamed over the target, preserving the original permissions. The result returns the new hash. A failed write leaves the original untouched.
- Content must be valid UTF-8, and the original line endings (LF or CRLF) are preserved on save. A file that contains NUL bytes is never written.

D3: Interplay with agents and unsaved work.
- While the session's agent is running a turn, edit mode cannot be entered and an open editor becomes read-only with a note "Agent is running". Unsaved text stays in the editor, and Save is disabled until the turn ends. This removes the common race; the hash check in D2 covers the rest (a shell command, another tool).
- Switching to another file, another tab, another session, or closing the panel with unsaved edits asks first (Save, Discard, Cancel). A file removed or changed on disk while open (via ADR-0060.D4 live updates, once accepted) shows a banner and does not replace the editor's text.
- Editing never runs git or any command. A saved change simply appears in `ChangedFiles` and the Changes tab through git, like any other change.

## Consequences

Users can fix small things without leaving the app. The cost is the first write path in the workspace module, which must be as strict as the read path: the whole safety story is D2 (validation, existing regular file, atomic, hash check, UTF-8, size cap). Editing and agents can still both change a file between save attempts; the hash check turns that into an explicit choice, not silent data loss.

Tests must prove:
- `write_file` rejects `..`, absolute paths, symlink targets and symlinks pointing outside the root, a directory, a missing file (no creation), a binary file, non-UTF-8 content, and a file over 1 MiB (Rust, real temp repo).
- A stale `expected_hash` writes nothing and returns the "changed on disk" error; a matching hash writes, returns the new hash, preserves permissions and CRLF, and leaves no temp file on success or failure.
- The write is atomic: a simulated failure after the temp file is created leaves the original bytes unchanged.
- The UI: Edit is hidden for binary, truncated and over-limit files; Save sends the hash that was loaded; a conflict shows Reload / Overwrite / Keep editing and writes nothing until Overwrite; Discard restores the saved text.
- While the session's agent is running, edit mode is blocked and an open editor is read-only with Save disabled; unsaved edits prompt before switching file, tab or session.
- ⌘S saves only while the editor is focused and does not clash with existing shortcuts.

Open questions for review before accepting:
1. Should editing be allowed in a session's worktree only, or also in the project root checkout? This proposal allows both because both are validated roots.
2. Is blocking edits while the agent runs too strict? The alternative is to allow it and rely on the hash check alone.
3. Should creating, renaming and deleting files be the next ADR, or stay out of the app?
