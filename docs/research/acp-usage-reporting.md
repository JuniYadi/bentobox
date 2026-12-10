# ACP usage reporting by harness

Probed 2026-12-10 by sending two one-line prompts in one ACP session over stdio to each harness (`session/prompt` twice, logging the result `usage` and every `usage_update`). Adapters were the ones BentoBox launches (`@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`, `opencode acp`, `agy acp`). Related: ADR-0084, ADR-0002.

## What the protocol offers

- `session/prompt` result `usage` (`inputTokens`, `outputTokens`, `cachedReadTokens`, `cachedWriteTokens`, `thoughtTokens`, `totalTokens`). In `agent-client-protocol-schema` 1.22 it exists only with the `unstable_end_turn_token_usage` feature. The field docs say "across all turns" but every harness below reports the turn alone.
- `session/update` `usage_update` (`used`, `size`, optional cumulative `cost`): a context snapshot, not a token total.

## Results

| Harness | Result `usage` | `usage_update` | Model id reported |
|:--|:--|:--|:--|
| agy | yes, all six fields | `used`/`size`, no cost | `gemini-4-neon-high` (effort in the name) |
| opencode | yes, no cache write | `used`/`size`, `cost` (0 on a free model) | `opencode/big-pickle` |
| claude | yes, no thought tokens | `used`/`size`, `cost` after the first turn, rate-limit windows in `_meta` | `sonnet` (alias); real id `claude-sonnet-5-5` in `_meta["_claude/model"]` |
| codex | yes, all six fields | `used`/`size`, no cost | `gpt-6.1-terra[medium]` (effort in brackets) |

Turn 1 / turn 2 `usage` (input, output, cache read, cache write, thought, total):

- agy: 10899, 23, 0, 0, 21, 10922 / 2296, 24, 8703, 0, 21, 11023
- opencode: 5703, 12, 4096, -, 14, 9825 / 94, 13, 9728, -, 7, 9842
- claude: 2, 4, 9559, 14226, -, 23791 / 2, 5, 12017, 16192, -, 28216
- codex: 3637, 5, 9088, 0, 0, 12730 / 198, 6, 12544, 0, 0, 12748

## Conclusions

- Turn 2 differs from turn 1 in every harness, so values are per turn and can be stored as they are, never differenced.
- `inputTokens` excludes cached tokens everywhere (`total = input + output + cache read [+ cache write]`), so input, cache read and cache write are priced separately.
- Thought tokens are not uniform. agy's total does not add them (they are inside output); opencode's total does (`94 + 13 + 9728 + 7 = 9842`). Billable output = `output + min(thought, max(0, total - (input + output + cache read + cache write)))`.
- Model names need normalising before a price lookup: strip a `[effort]` suffix, a trailing `-low|-medium|-high|-xhigh`, a `provider/` prefix (kept as a provider hint) and a `-YYYYMMDD` date. Claude's alias should be replaced with `_meta["_claude/model"]` from the latest `usage_update`.
- Claude, and only Claude among these four, reports a cumulative `cost`; keep it as `reported`, separate from the estimate.
