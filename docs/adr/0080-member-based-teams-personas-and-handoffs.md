---
adr: ADR-0080
decisions:
  D1:
    title: Model Teams as a roster of named Members with personas, cost tiers, avatars, and per-member harness/model:effort fallback chains
    state: proposed
    paths: ["src-tauri/src/teams/**", "src-tauri/src/db/**", "src/features/teams/**"]
    protected: false
    use_cases: []
  D2:
    title: Provide pre-created Team templates (Development, SEO, Marketing, Sales) and allow custom members with prompt-generated personas
    state: proposed
    paths: ["src-tauri/src/teams/**", "src/features/teams/**"]
    protected: false
    use_cases: []
  D3:
    title: Auto-generate a Leader orchestration playbook from the team's member roster, specialties, cost tiers, and handoff rules
    state: proposed
    paths: ["src-tauri/src/teams/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: []
  D4:
    title: Route member-to-member handoffs through the target member's fallback chain and continue mid-task failures on the next model with context preserved
    state: proposed
    paths: ["src-tauri/src/handoff/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: []
  D5:
    title: Represent each member with a deterministic offline-first avatar (SVG/icon + color badge) with optional emoji or custom image override
    state: proposed
    paths: ["src-tauri/src/teams/**", "src/features/teams/**", "src/features/session/**"]
    protected: false
    use_cases: []
---

# ADR-0080: Member-Based Teams, Personas, Templates, and Handoff Fallback

## Context

Under ADR-0011, a Team is only an ordered list of `(harness, model, effort)` steps bound to a flat role (`orchestrator`, `sub_agents`, `review`). In practice this makes Teams feel useless:
- There are no named **members** with distinct **personas** or purposes (e.g., Leader, Researcher, Builder, Reviewer).
- Users cannot start from ready-made domain teams (Development, SEO, Marketing, Sales) and simply assign `harness/model:effort` per member.
- Handoffs (`src-tauri/src/handoff/dispatch.rs`) require manually picking a raw harness/model rather than handing off to a team member, and fallback only handles startup/quota/offline errors rather than continuing a failed/stuck task on the next model with context preserved.
- Cheap vs. frontier model selection is only used at one-time team generation rather than per-member runtime routing.

## Decision

### D1: Member-based Team model
- Evolve `Team` from a single flat step list to a **Team** containing an ordered roster of **TeamMember** entries.
- Each `TeamMember` stores:
  - `id`, `team_id`, `name` (e.g., `Leader`, `Researcher`, `Builder`, `Reviewer`)
  - `role_kind` (`leader` | `researcher` | `builder` | `reviewer` | `custom`)
  - `purpose` (short description of what this member owns)
  - `persona_prompt` (system/persona instructions injected when this member runs)
  - `cost_tier` (`cheap` | `balanced` | `frontier`)
  - `avatar` (serialized avatar descriptor, see D5)
  - `steps`: ordered `TeamStep[]` (`harness`, `model`, `effort`) representing that member's primary and fallback models.

### D2: Pre-created Team templates, custom members, and prompt-to-persona generation
- Ship built-in **Team Templates** users can instantiate in one click and customize by picking `harness/model:effort` (or auto-filling from detected harnesses by `cost_tier`):
  - **Development**: `Leader`, `Researcher` (cheap), `Builder`, `Reviewer`
  - **SEO**: `Strategist` (leader), `Keyword & SERP Researcher` (cheap), `Content Writer`, `SEO Auditor`
  - **Marketing**: `Campaign Lead` (leader), `Audience Researcher` (cheap), `Copywriter`, `Brand Reviewer`
  - **Sales**: `Sales Lead` (leader), `Account Researcher` (cheap), `Outreach Writer`, `Pitch Reviewer`
- Allow adding, editing, reordering, and removing **custom members** in any team.
- Add a **Prompt → Persona** generator: user enters a short instruction (1–2 sentences) and Bentobox uses a cheap/fast model (with deterministic template fallback if no model is available) to generate `purpose` and `persona_prompt`, which remain user-editable.

### D3: Auto-generated Leader playbook
- Whenever a team's members are created or updated, generate (and keep editable) the `leader` member's **orchestration playbook** summarizing:
  - Each member's `name`, `role_kind`, `purpose`, and `cost_tier`
  - When to delegate to cheap/research members first vs. builder/reviewer members
  - Handoff expectations (e.g., `Researcher` → `Leader`/`Builder` → `Reviewer`).
- Inject this playbook into the Leader's runtime context so it routes work across members efficiently without requiring manual prompt engineering.

### D4: Member-routed handoffs and mid-task continuation fallback
- Extend handoff dispatch to accept a target `member_id` (or `team_id` + `role_kind`) in addition to raw `harness/model`.
- When a member runs and fails (rate limit, quota exhaustion, offline, crash, or execution failure), package the current handoff envelope / partial progress and **continue on the next `TeamStep`** in that member's chain while preserving `persona_prompt` and task context.
- Record member identity and fallback/continuation events in the runner event log.

### D5: Offline-first Member Avatars
- Store an `avatar` descriptor per `TeamMember` supporting:
  - **Default**: Deterministic local SVG avatar (geometric/identicon or role-icon + deterministic accent color ring seeded by member ID/name) — zero network dependency and crisp at 20px–48px in chat, agent rail, and settings.
  - **Optional overrides**: User-selected emoji or local image file.

## Consequences

- **Easier**: Users can adopt domain-specific multi-agent teams immediately, mix cheap research models with frontier leaders, and recover mid-task when a model fails without losing persona or context.
- **Harder**: Requires a SQLite migration for `team_members` (with backward-compatible migration from existing `teams`/`team_steps`), runner/handoff integration to pass `persona_prompt` and continue on failure, and UI updates in Teams settings, Chat/Agent Rail, and Handoff modal.
- **Tests must prove**:
  - Existing `teams` data migrates cleanly to member-based teams without data loss.
  - Built-in templates instantiate with valid personas, cost tiers, and auto-generated Leader playbooks.
  - Prompt-to-persona generation produces editable `persona_prompt` and falls back cleanly when offline.
  - Member handoff dispatches using the member's `persona_prompt` and primary `TeamStep`, and continues on the next `TeamStep` with preserved context when the primary step fails.
