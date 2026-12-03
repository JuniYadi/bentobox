---
adr: ADR-0040
decisions:
  D1:
    title: Show a shell control only when it can act; GitHub panel closed by default, contextual worktree chip, quiet sidebar and status bar
    state: proposed
    paths: ["src/App.tsx", "src/components/layout/**", "src/features/workspace/**", "src/features/settings/**", "src/features/github/**"]
    protected: false
    use_cases: [SIMP-1, SIMP-3, SIMP-6]
  D2:
    title: Chat has no plan modes; the composer is picker, overflow menu and Send, and multi-step work appears as an inline plan card
    state: accepted
    paths: ["src/features/session/**", "src/features/picker/**", "src/features/runner/**", "src-tauri/src/session/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: [SIMP-4, SIMP-9]
  D3:
    title: First run shows only the welcome card until the first project is added
    state: proposed
    paths: ["src/App.tsx", "src/features/project/**", "src/components/layout/**"]
    protected: false
    use_cases: [SIMP-2]
  D4:
    title: Each setting has one home, and Settings has five sections
    state: proposed
    paths: ["src/features/settings/**", "src/features/teams/**", "src/features/updater/**", "src/features/session/**", "src/components/layout/**"]
    protected: false
    use_cases: [SIMP-5, SIMP-7]
  D5:
    title: Agent detail shows only controls that work
    state: proposed
    paths: ["src/features/agent-detail/**"]
    protected: false
    use_cases: [SIMP-8]
  D6:
    title: UI type sizes come from DESIGN.md tokens, and the updated frames are the visual reference
    state: proposed
    paths: ["scripts/design-tokens.*", "src/styles/**", "src/components/**", "src/features/**"]
    protected: false
    use_cases: [SIMP-10]
---

# ADR-0040: Simplified UI

## Context

A user who wants to type a prompt and get work done meets the whole orchestration product at once. An audit of the running app at 1400px (one project, one session) counted 32 always-visible interactive controls; 7 of them are needed for a first task.

- The GitHub panel opens by default on any window at least 1200px wide (`App.tsx`, `rightCollapsed` default) and lists issues before any task starts.
- The top bar always shows `Worktrees off ⌄`, `Project settings ⌄` and a `Plan → Approve → Build → Review` stepper, even when no plan exists (ADR-0028.D1, ADR-0038.D2, ADR-0038.D3).
- The composer shows Team, Mode, model picker, Show activity, Concise, Worktree, `Create plan` and Send (ADR-0027.D3, ADR-0031.D3, ADR-0032.D4, ADR-0034.D3, ADR-0034.D4). A first prompt has two submit paths, and Mode lists only `Auto` before a run.
- Worktree isolation is set in four places and project defaults in three.
- With no projects, onboarding is surrounded by the sidebar, the GitHub panel and a status bar of "Unavailable" labels (ADR-0037.D1, ADR-0027.D5).
- Settings has eight sections; Updates appears twice, and routing defaults appear in both Teams and Routing (ADR-0030.D1, ADR-0033.D4).
- Agent detail shows permanently disabled `Pause` and `Take over` buttons with explanatory text (ADR-0029.D2).
- The design specs disagree with each other and with the code (seven, four and eight settings sections), and the `text-meta` utility used across the UI is never generated because `scripts/design-tokens.ts` does not emit it into `@theme inline`.

The owner reviewed a first proposal and decided that chat must not expose Ask, Plan, Build or Review modes. The 12 frames in `.design/frames/` were updated in place to the simplified UI and are the visual reference for this ADR. The PRD use cases are SIMP-1 to SIMP-10 in `docs/PRD.md`.

## Decision

### D1: Show a shell control only when it can act

The app shell follows one rule: a control is visible when it can act, not because the feature exists (SIMP-1, SIMP-3, SIMP-6).
- **Right panel:** the GitHub panel starts collapsed at every window width. The user's last open or closed choice still persists, and a top-bar GitHub icon and `⌥⌘B` open it.
- **Top bar:** breadcrumb, the branch as plain text, and the panel toggle. The worktree chip `Worktree · <branch> ⌄` appears only when the session runs in a worktree, and opens the existing lifecycle popover (ADR-0038.D2 behavior is unchanged). `Project settings` leaves the top bar for the project row's context menu (`Project settings…`).
- **Sidebar footer:** `Settings` and `Collapse` only. Team quick-jump buttons and `Manage teams` move to Settings, and `Help` moves to `⌘/`. The `Show archived` switch moves into the search palette and the project context menu.
- **Status bar:** one aggregated indicator such as `● 3 agents ready` (amber or red if any harness is not ready), whose popover lists per-harness readiness, quota and `gh` status. Session usage shows only while a session is active. Nothing renders without a session. The separation of session usage and account quota (ADR-0002.D1) is unchanged.

### D2: Chat has no plan modes

The user types and presses Send; there is one submit path (SIMP-4, SIMP-9).
- **Composer toolbar:** model picker (ADR-0024.D1, ADR-0032.D1), a `⋯` menu, and Send, which becomes Stop while running. The `⋯` menu holds Run in worktree, Concise replies, Show tool activity, and Team (only when teams exist). Inline `@harness/model:effort` and `@team:` routes stay (ADR-0012, ADR-0022.D2).
- **Plan entry:** a prompt that starts with `/plan ` sends the rest of the text to the orchestrator as a goal, and the reply appears as the inline plan card. Any other prompt starts a direct run (ADR-0018.D1). `/plan` cannot be combined with an inline route.
- **Removed from chat:** the `Create plan` button, the `Mode` dropdown, the Team picker, the toolbar Worktree, Concise and Show activity controls, and the `Plan → Approve → Build → Review` stepper.
- **Inline plan card:** when the orchestrator proposes multi-step work, one card appears in the conversation with numbered steps, each step's harness and model, and the actions `Run plan`, `Edit` and `Dismiss`.
  - `Run plan` approves the displayed revision and starts its tasks. It is the approval boundary of ADR-0010.D1 and ADR-0028.D3 under a new label, not a removal of approval.
  - `Edit` turns titles, assignments and order into inputs inside the card and saves a new revision (ADR-0038.D4, ADR-0028.D2).
  - After the run starts, the same card shows each step as done, running or pending, plus `Stop`. No other progress chrome appears.
  - Reviewing results uses the existing diff, permission and worktree flows; review is not a phase in the UI.
- Backend plan phases stay in session state. This decision changes only how they are shown.
- Agent session modes (ADR-0018.D3) are still chosen by policy. A mode choice reappears in the UI only when the running agent advertises more than one mode, as a chip next to the picker.

### D3: First run shows only the welcome card

With no projects registered, the window shows only the welcome card: `Add project`, detected harnesses with their readiness, and a link to Settings (SIMP-2). The sidebar, right panel and status bar appear once the first project is added.

### D4: Each setting has one home, and Settings has five sections

| Setting | Home |
|---|---|
| Worktree for this message | composer `⋯` |
| Worktree default | Settings → Advanced |
| Worktree lifecycle (diff, merge, discard, adopt) | worktree chip popover |
| Project defaults (harness, model, effort, team, worktree) | project context menu → Project settings… dialog |
| Global defaults and routing | Settings → Teams & routing, listed once |
| Team for this message | composer `⋯`, or `@team:` |

Settings has five sections: General (including updates), Agents (harnesses and custom ACP agents), Teams & routing, GitHub, and Advanced (worktrees, keybindings, concurrency, adapter launcher). Each agent card shows enable, default effort, status and sign-in. Executable path, concurrency, per-model effort and adapter launcher sit under a collapsed `Advanced ›` on each card (ADR-0025.D1 and ADR-0033.D2/D3 behavior unchanged). This covers SIMP-5 and SIMP-7.

### D5: Agent detail shows only controls that work

Agent detail drops the disabled `Pause` and `Take over` buttons and their explanatory text, and keeps `Stop` with its confirmation (ADR-0035.D4) (SIMP-8). A control returns when its capability exists.

### D6: UI type sizes come from tokens, and the updated frames are the reference

`scripts/design-tokens.ts` emits `--text-meta` and `--text-label` into `@theme inline`, so the `text-meta` and `text-label` utilities exist in the shipped bundle (SIMP-10). Components replace arbitrary sizes (`text-[10px]`, `text-[11px]`, fixed pixel widths and paddings) with tokens and the spacing scale. The 12 updated frames in `.design/frames/` are the visual reference for this ADR, replacing their earlier versions under ADR-0016.D1 and ADR-0026.D2. Their `docs/design/*.md` specs are rewritten to match when this ADR is accepted.

## Supersession on acceptance

These accepted decisions remain historical records. When each decision here is accepted, the following parts are superseded:
- D1: ADR-0027.D5 (all status-bar items always visible); the always-visible top-bar worktree toggle and project settings in ADR-0038.D2 and ADR-0038.D3; the sidebar team list and archived switch in ADR-0027.D1.
- D2: ADR-0028.D1 (stepper and phase in chat); the `Approve & build` label in ADR-0028.D3 and ADR-0038.D4; ADR-0027.D3 and ADR-0031.D3 toolbar switches; ADR-0032.D4 and ADR-0034.D4 mode controls; the toolbar toggle in ADR-0034.D3; ADR-0016.D3's reference to the old plan frame.
- D3: the surrounding-shell part of ADR-0037.D1.
- D4: the section list in ADR-0030.D1 and ADR-0033.D4; the top-bar placement in ADR-0038.D3.
- D5: the disabled Pause and Take over controls in ADR-0029.D2.

## Consequences

- The always-visible control count on the main screen drops from 32 to 12. Features stay; they move behind context or one overflow menu.
- One submit path removes the first-prompt choice between Send and Create plan. Plans still need an explicit `Run plan` unless the small-plan auto-run setting applies.
- Moving project settings and teams out of the shell adds one click for people who use them often. `@team:` and `@harness/model` routes remain the fast path.
- Behavior tests must prove:
  - the right panel is collapsed on first launch and keeps the persisted choice;
  - the worktree chip renders only when the session has a worktree;
  - no stepper, `Create plan` or `Mode` control renders in chat;
  - `Run plan` approves only the displayed revision, and a stale revision is refused;
  - first run renders no sidebar, right panel or status bar;
  - Settings has five sections and each setting appears once;
  - `text-meta` produces an 11px size in the built CSS.

## Open questions

- Should small plans run without `Run plan` by default, or only when `Auto-approve small plans` is on?
- Should the right panel start closed only on first launch, or always?
