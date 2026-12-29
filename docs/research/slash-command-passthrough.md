---
sources:
  - https://agentclientprotocol.com/protocol/slash-commands
  - https://code.claude.com/docs/en/agent-sdk/slash-commands
  - https://code.claude.com/docs/en/goal
retrieved: 2026-12-29
version: "claude-agent-acp 0.120.1 (claude-agent-sdk 0.3.355), codex-acp 2.18.0"
---

# Slash command passthrough over ACP

## Facts relied on

- ACP: an agent advertises commands with `available_commands_update`. A client runs one by sending it as text in a normal `session/prompt`.
- Claude Agent SDK: "To run a command, start your prompt string with `/<name>`." An unmatched name reaches the model as an ordinary message.
- `codex-acp` (`parseCommand`, `dist/index.js`): only the first content block is read; it is trimmed and must start with `/`. It lists a `goal` command (`[<objective>|clear|pause|resume]`).
- Claude Code: `/goal <condition>` keeps working until the condition is met; it works in non-interactive mode and is unavailable when hooks are disabled.

## Not verified

- That `claude-agent-acp` advertises `goal`, and that `/goal` runs through it.
- No command was run live against either adapter.
- How long after `session/new` each adapter sends its command list.

## Options considered

- Pass through only advertised commands (chosen).
- Pass through anything shaped like `/name`: simpler, but drops the instruction lines from ordinary text such as `/tmp is full`.
