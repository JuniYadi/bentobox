---
adr: ADR-0073
decisions:
  D1:
    title: A running turn shows a Reasoning block that shimmers while the agent thinks and collapses to "Thought for Ns" with its thoughts
    state: accepted
    paths: ["src/components/chat/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Shell command tool output is shown in a Terminal block with a running indicator and a copy button
    state: accepted
    paths: ["src/components/chat/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: When a turn finishes, follow-up suggestion chips appear above the composer and a click fills the prompt
    state: accepted
    paths: ["src/components/chat/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: The context ring is high-contrast in dark mode and its tooltip becomes a Context card with percentage, used and total tokens
    state: accepted
    paths: ["src/components/chat/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0066.D4"]
---

# ADR-0073: Reasoning, Terminal, Suggestions and Context card in the chat

## Context
The chat shows a plain spinner with "Thinking..." while a turn runs, prints tool output as text, ends a turn with nothing to click, and shows context usage as a low-contrast ring (`stroke-muted`) that is hard to see in dark mode with a native `title` tooltip that is slow and hard to trigger. The shadcn AI Elements patterns Reasoning, Terminal, Suggestion and Context solve each of these. The AI Elements packages depend on the Vercel `ai` SDK and Streamdown, which this app does not use, so the patterns are written in `src/components/chat/` with Radix, Tailwind and the existing Tooltip and Collapsible. No new dependency is added.

## Decision
D1: While a task is running or queued, the chat shows a Reasoning block in place of the spinner row: a shimmering "Thinking…" title (or `Running <tool>…`), the Stop button kept beside it. It shows the agent's `agent_thought` text and is open while thinking. When the turn ends it collapses to "Thought for Ns" and can be reopened.

D2: A tool call whose output is a shell command result renders in a Terminal block: dark monospace surface, the command as header, a running indicator while the tool is in progress, auto-scroll to the newest output, and a copy button. Other tool output is unchanged.

D3: When a task reaches `review` or `completed`, up to three suggestion chips appear above the composer. They are fixed, context-based phrases (for example Run the tests, Explain the changes, Commit these changes), not model-generated, so they cost no tokens. Clicking a chip puts its text in the prompt without sending. They disappear when the user types or a new turn starts.

D4: The ring stays a ring, always visible. Its track and fill use foreground-based colours with enough contrast in dark mode, and it turns the warning colour at 90% or more. Hover or focus opens a Context card instead of the native `title`: percentage, `used / size` tokens, and "Context usage not reported yet" when unknown. The meter keeps its ARIA role. This supersedes ADR-0066.D4 for the tooltip and the ring colours only.

## Consequences
Thinking and finished states are readable at a glance and long shell output stays contained. Users get one-click next steps, but the chips are generic; model-generated suggestions can be a later ADR. The context numbers are reachable by hover, focus and screen readers. Tests prove the Reasoning running and collapsed states, Terminal rendering and copy, chip display, click-to-fill and dismissal, the ring contrast classes, and the Context card content including the unknown state.
