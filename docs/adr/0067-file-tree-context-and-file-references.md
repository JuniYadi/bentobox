---
adr: ADR-0067
decisions:
  D1:
    title: Files tab rows have a context menu with Add to chat context, which inserts an @path reference into the composer
    state: accepted
    paths: ["src/features/files/**", "src/components/ui/file-tree.tsx", "src/components/ui/context-menu.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: The same context menu copies a file or folder's absolute path or its path relative to the tree root
    state: accepted
    paths: ["src/features/files/**", "src/components/ui/file-tree.tsx", "src/components/ui/context-menu.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Typing @ in the composer also suggests files under the session root, found by a bounded, root-validated backend search
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src/features/files/**", "src/features/session/ChatView.tsx", "src/features/routing/**"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: The Files preview shows line numbers
    state: accepted
    paths: ["src/features/files/FilesPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D5:
    title: The Files preview takes more of the panel by default and can be expanded to fill it
    state: accepted
    paths: ["src/features/files/FilesPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0067: File tree context actions and file references in the composer

## Context

ADR-0060.D1 added the Files tab with a "Use as prompt reference" button that only appears after a file is selected. Users report that rows cannot be added to the chat context, that right-click shows only the WebKit text menu with no way to copy a path, that `@` in the composer lists only harnesses, models and teams, and that the preview has no line numbers and is small.

An `@path` token such as `@src/foo.ts` collides with the inline routing syntax (ADR-0012): the chip logic reads `@src/foo.ts` as an unknown harness `src` and the send path cuts the token from the prompt.

## Decision

D1: Each row of the Files tree has a context menu (Radix ContextMenu). **Add to chat context** inserts `@relative/path` for a file, or `@relative/dir/` for a folder, into the composer through the existing `onUseAsPrompt`. It is disabled when prompting is disabled.

D2: The same menu has **Copy path** (absolute, root joined with the relative path) and **Copy relative path**.

D3: In the composer, `@query` suggests files as well as routes. Backend command `search_files(root, query, limit)` lists tracked and untracked non-ignored files (`git ls-files`, bounded timeout), falling back to a bounded walk that skips `.git`, `node_modules` and `target` outside a repository. Matches rank by file-name prefix, then file-name substring, then path substring, and return at most 20. The root goes through the ADR-0060.D3 validation and no path is followed outside it. Choosing a file suggestion inserts `@path ` and no route. A token `@a/b` where `a` is not a known harness is a file reference, and so not a route, when its last segment contains a dot or it ends with `/`. Such tokens produce no route chip and stay in the prompt text.

D4: The preview renders with line numbers.

D5: The preview takes about 60% of the Files panel by default, and an expand control makes it fill the panel and hides the tree until collapsed.

## Consequences

Users can reference files from the tree and from `@`. An unknown harness typed with a dotted model, for example `@claud/sonnet-4.5`, is now read as a file reference and shows no unknown-harness warning. Tests must prove the menu actions, the search ranking and root validation, the route/file token split, line numbers, and the expand control.
