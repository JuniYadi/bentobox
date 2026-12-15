---
adr: ADR-0092
decisions:
  D1:
    title: Preserve key names and separator in key-value secret redaction instead of erasing the entire assignment
    state: accepted
    paths: ["src-tauri/src/db/mod.rs"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Keep key-value redaction single-line and skip empty or placeholder/example values
    state: accepted
    paths: ["src-tauri/src/db/mod.rs"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0092: Value-Only Secret Redaction and Placeholder Allowlist

Extends [ADR-0005](./0005-embedded-sqlite-for-coordination-and-event-log.md) (`D1`).

## Context

`redact_text` in `src-tauri/src/db/mod.rs` sanitizes event payloads and diagnostic logs before persistence. Two flaws in `KEY_VALUE_PATTERN` and `redact_key_value` caused frequent false positives in agent replies and `.env.example` snippets:

1. **Key names were erased:** `redact_key_value` replaced the entire `key=value` or `key: value` match with `[REDACTED]`, hiding which variable or field was referenced even when no real secret existed.
2. **Newline-spanning separators and missing placeholder checks:** `\s*` around `:` / `=` matched `\r`/`\n` (causing an empty `ENV_KEY=` at end-of-line to swallow the next line), and empty quotes (`""`, `''`) or common example/template values (`changeme`, `your_...`, `<secret>`, `${VAR}`, `example`, `dummy`, `xxx`) were redacted. Similarly, `\s+` after `basic` matched ordinary prose like `basic auth`.

## Decision

- **D1:** Update `redact_key_value` in `src-tauri/src/db/mod.rs` to preserve `{lead}{key}{sep}` and replace only the value with `[REDACTED]`, so `DB_PASSWORD=hunter2` becomes `DB_PASSWORD=[REDACTED]`.
- **D2:** Constrain key-value separators and quoted values to a single line (`[^\S\r\n]*`, `[^"\r\n]*`, `[^'\r\n]*`), skip redaction for empty values (`""`, `''`) and common fake/placeholder/template values (`<...>`, `${...}`, `{{...}}`, `changeme`, `placeholder`, `example`, `sample`, `dummy`, `fake`, `test`, `todo`, `tbd`, `your_*`, `your-*`, repeated `.`/`*`/`x`/`-`/`_`), and require `basic` auth tokens (outside `Authorization:` headers) to look like base64 credentials (`[A-Za-z0-9+/=_-]{12,}`).

## Consequences

- **Readable replies and `.env.example` output:** Env var names remain visible and example templates with empty or fake values are no longer mangled into `[REDACTED]`.
- **Real secrets still redacted:** Non-placeholder values on sensitive keys, `Bearer` tokens, `Authorization:`/`Cookie:` headers, URLs with embedded passwords, CLI flags, and known token prefixes (`ghp_`, `sk-`, `AKIA`, JWTs, private keys) continue to be masked.
- **Tests must prove:**
  - `redact_text` preserves key names (`DB_PASSWORD=[REDACTED]`) while still removing secret values.
  - Empty values, multiline `ENV_SECRET=\nPORT=3000`, `.env.example` placeholders, and prose like `basic auth` remain intact.
