// @adr ADR-0081.D1
use crate::db::Store;
use rusqlite::params;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ParsedPrUrl {
    pub url: String,
    pub repo: String,
    pub number: u64,
}

fn is_valid_slug(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && segment.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

/// Extracts normalized `https://github.com/<owner>/<repo>/pull/<number>` URLs from text.
pub(crate) fn extract_github_pr_urls(text: &str) -> Vec<ParsedPrUrl> {
    let mut results = Vec::new();
    let lower = text.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(pos) = lower[offset..].find("https://github.com/").or_else(|| lower[offset..].find("http://github.com/")) {
        let abs = offset + pos;
        let scheme_len = if lower[abs..].starts_with("https://") { "https://github.com/".len() } else { "http://github.com/".len() };
        let rest = &text[abs + scheme_len..];
        let mut parts = rest.splitn(4, '/');
        if let (Some(owner), Some(repo), Some(kind), Some(tail)) = (parts.next(), parts.next(), parts.next(), parts.next()) {
            if is_valid_slug(owner) && is_valid_slug(repo) && kind.eq_ignore_ascii_case("pull") {
                let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Some(number) = digits.parse::<u64>().ok().filter(|n| *n > 0) {
                    let url = format!("https://github.com/{owner}/{repo}/pull/{number}");
                    if !results.iter().any(|existing: &ParsedPrUrl| existing.url == url) {
                        results.push(ParsedPrUrl { url, repo: format!("{owner}/{repo}"), number });
                    }
                }
            }
        }
        offset = abs + scheme_len;
    }
    results
}

fn contains_tokens_in_order(haystack: &str, tokens: &[&str]) -> bool {
    let words: Vec<String> = haystack
        .split(|c: char| c.is_whitespace() || matches!(c, '&' | '|' | ';' | '(' | ')' | '"' | '\''))
        .filter(|w| !w.is_empty())
        .map(|w| w.to_ascii_lowercase())
        .collect();
    words.windows(tokens.len()).any(|window| {
        window.iter().zip(tokens.iter()).all(|(w, t)| {
            if *t == "gh" {
                w == "gh" || w.ends_with("/gh") || w.ends_with("\\gh")
            } else {
                w == *t
            }
        })
    })
}

pub(crate) fn is_pr_create_tool_call(tool: Option<&str>, target: Option<&str>) -> bool {
    if let Some(target) = target {
        if contains_tokens_in_order(target, &["gh", "pr", "create"]) {
            return true;
        }
    }
    if let Some(tool) = tool {
        let t = tool.to_ascii_lowercase();
        if t.contains("create_pull_request") || t.contains("open_pull_request") || t.contains("create_pr") || t.contains("open_pr") {
            return true;
        }
    }
    false
}

pub(crate) fn is_pr_merge_tool_call(tool: Option<&str>, target: Option<&str>) -> bool {
    if let Some(target) = target {
        if contains_tokens_in_order(target, &["gh", "pr", "merge"]) {
            return true;
        }
    }
    if let Some(tool) = tool {
        let t = tool.to_ascii_lowercase();
        if t.contains("merge_pull_request") || t.contains("merge_pr") {
            return true;
        }
    }
    false
}

impl Store {
    pub(crate) fn record_session_pr(&self, session_id: i64, pr: &ParsedPrUrl, head_branch: Option<&str>) -> Result<(), String> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO session_prs (session_id, pr_url, pr_number, repo, head_branch, state)
             VALUES (?1, ?2, ?3, ?4, ?5, 'OPEN')
             ON CONFLICT(session_id, pr_url) DO UPDATE SET
               head_branch = COALESCE(excluded.head_branch, session_prs.head_branch)",
            params![session_id, pr.url, pr.number as i64, pr.repo, head_branch],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub(crate) fn auto_archive_on_merge_enabled(&self) -> Result<bool, String> {
        Ok(self
            .setting_value("github.auto_archive_on_merge")?
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    }

    pub(crate) fn archive_sessions_if_enabled(&self, session_ids: &[i64]) -> Result<Vec<i64>, String> {
        if session_ids.is_empty() || !self.auto_archive_on_merge_enabled()? {
            return Ok(Vec::new());
        }
        let conn = self.connection()?;
        let mut archived = Vec::new();
        for &id in session_ids {
            let changed = conn
                .execute(
                    "UPDATE sessions
                     SET archived_previous_state = CASE WHEN archived = 0 THEN state ELSE archived_previous_state END,
                         state = 'closed',
                         archived = 1
                     WHERE id = ?1 AND archived = 0 AND sticky = 0",
                    [id],
                )
                .map_err(|e| e.to_string())?;
            if changed > 0 {
                archived.push(id);
            }
        }
        Ok(archived)
    }

    /// Marks matching OPEN tracked PRs as MERGED and archives their sessions when enabled.
    /// Returns the list of newly archived session IDs.
    pub(crate) fn handle_pr_merged(&self, pr_url: Option<&str>, pr_number: Option<u64>, repo: Option<&str>) -> Result<Vec<i64>, String> {
        let parsed_from_url = pr_url.and_then(|u| extract_github_pr_urls(u).into_iter().next());
        let normalized_url = parsed_from_url.as_ref().map(|p| p.url.as_str()).or(pr_url);
        let resolved_repo = parsed_from_url.as_ref().map(|p| p.repo.as_str()).or(repo);
        let resolved_number = parsed_from_url.as_ref().map(|p| p.number).or(pr_number);

        let session_ids: Vec<i64> = {
            let conn = self.connection()?;
            let mut ids = Vec::new();
            if let Some(url) = normalized_url {
                let mut stmt = conn
                    .prepare("SELECT session_id FROM session_prs WHERE pr_url = ?1 AND state = 'OPEN'")
                    .map_err(|e| e.to_string())?;
                let rows = stmt.query_map([url], |row| row.get::<_, i64>(0)).map_err(|e| e.to_string())?;
                for id in rows.flatten() {
                    if !ids.contains(&id) { ids.push(id); }
                }
                conn.execute("UPDATE session_prs SET state = 'MERGED' WHERE pr_url = ?1 AND state != 'MERGED'", [url])
                    .map_err(|e| e.to_string())?;
            } else if let (Some(repo_name), Some(num)) = (resolved_repo, resolved_number) {
                let mut stmt = conn
                    .prepare("SELECT session_id FROM session_prs WHERE repo = ?1 AND pr_number = ?2 AND state = 'OPEN'")
                    .map_err(|e| e.to_string())?;
                let rows = stmt.query_map(params![repo_name, num as i64], |row| row.get::<_, i64>(0)).map_err(|e| e.to_string())?;
                for id in rows.flatten() {
                    if !ids.contains(&id) { ids.push(id); }
                }
                conn.execute(
                    "UPDATE session_prs SET state = 'MERGED' WHERE repo = ?1 AND pr_number = ?2 AND state != 'MERGED'",
                    params![repo_name, num as i64],
                )
                .map_err(|e| e.to_string())?;
            }
            ids
        };

        self.archive_sessions_if_enabled(&session_ids)
    }

    pub(crate) fn mark_session_pr_merged_for_session(&self, session_id: i64, urls: &[ParsedPrUrl]) -> Result<Vec<i64>, String> {
        {
            let conn = self.connection()?;
            if urls.is_empty() {
                conn.execute("UPDATE session_prs SET state = 'MERGED' WHERE session_id = ?1 AND state = 'OPEN'", [session_id])
                    .map_err(|e| e.to_string())?;
            } else {
                for pr in urls {
                    conn.execute(
                        "UPDATE session_prs SET state = 'MERGED' WHERE session_id = ?1 AND pr_url = ?2",
                        params![session_id, pr.url],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        self.archive_sessions_if_enabled(&[session_id])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runner::events::EventWriter;
    use serde_json::json;
    use std::sync::Arc;

    fn test_store() -> Store {
        Store::open(std::env::temp_dir().join(format!(
            "bentobox-pr-tracking-{}-{}.sqlite",
            std::process::id(),
            uuid::Uuid::new_v4()
        )))
        .unwrap()
    }

    #[test]
    fn extracts_and_normalizes_github_pr_urls() {
        let text = "Created PR: https://github.com/JuniYadi/bentobox/pull/155#issuecomment-1 and https://github.com/JuniYadi/bentobox/pull/155.\nIgnore https://evil.com/github.com/o/r/pull/1 and https://github.com/o/r/pull/0";
        let urls = extract_github_pr_urls(text);
        assert_eq!(
            urls,
            vec![ParsedPrUrl {
                url: "https://github.com/JuniYadi/bentobox/pull/155".into(),
                repo: "JuniYadi/bentobox".into(),
                number: 155,
            }]
        );
    }

    #[test]
    fn detects_pr_create_and_merge_tool_calls() {
        assert!(is_pr_create_tool_call(Some("Bash"), Some("git push && gh pr create --fill")));
        assert!(is_pr_create_tool_call(Some("execute"), Some("/opt/homebrew/bin/gh pr create --title test")));
        assert!(is_pr_create_tool_call(Some("mcp__github__create_pull_request"), None));
        assert!(!is_pr_create_tool_call(Some("Bash"), Some("gh pr view 42")));
        assert!(!is_pr_create_tool_call(Some("Bash"), Some("gh issue create --title bug")));

        assert!(is_pr_merge_tool_call(Some("Bash"), Some("gh pr merge 155 --squash")));
        assert!(is_pr_merge_tool_call(Some("mcp__github__merge_pull_request"), None));
        assert!(!is_pr_merge_tool_call(Some("Bash"), Some("gh pr view 155")));
    }

    #[test]
    fn event_writer_tracks_pr_from_tool_call_and_archives_on_merge() { // [ADR-0081.D1]
        let store = test_store();
        let s1 = store.create_session("idle").unwrap();
        let s2 = store.create_session("idle").unwrap();
        store.setting_set("github.auto_archive_on_merge", &json!(true)).unwrap();

        let writer = EventWriter::new(store.clone(), s1, "t1".into(), Arc::new(|_, _| {}));
        writer
            .append(
                "tool_call",
                json!({
                    "tool": "Bash",
                    "status": "completed",
                    "target": "gh pr create --fill",
                    "output": "https://github.com/org/repo/pull/88\n",
                    "branch": "feat/pr-track"
                }),
            )
            .unwrap();

        let archived = store
            .handle_pr_merged(Some("https://github.com/org/repo/pull/88"), Some(88), None)
            .unwrap();
        assert_eq!(archived, vec![s1]);

        let conn = store.connection().unwrap();
        let s1_archived: i64 = conn.query_row("SELECT archived FROM sessions WHERE id = ?1", [s1], |r| r.get(0)).unwrap();
        let s2_archived: i64 = conn.query_row("SELECT archived FROM sessions WHERE id = ?1", [s2], |r| r.get(0)).unwrap();
        assert_eq!(s1_archived, 1);
        assert_eq!(s2_archived, 0);
    }

    #[test]
    fn event_writer_tracks_pr_from_agent_message_only_after_pr_create() {
        let store = test_store();
        let s1 = store.create_session("idle").unwrap();
        let s2 = store.create_session("idle").unwrap();
        store.setting_set("github.auto_archive_on_merge", &json!(true)).unwrap();

        // s2 only mentions an existing PR without creating one -> must not link
        let w2 = EventWriter::new(store.clone(), s2, "t2".into(), Arc::new(|_, _| {}));
        w2.append("agent_message", json!({"text": "Reviewing https://github.com/org/repo/pull/99"})).unwrap();

        // s1 ran gh pr create (without output) then reported URL in agent_message -> links
        let w1 = EventWriter::new(store.clone(), s1, "t1".into(), Arc::new(|_, _| {}));
        w1.append(
            "tool_call",
            json!({"tool": "Bash", "status": "completed", "target": "gh pr create --fill"}),
        )
        .unwrap();
        w1.append("agent_message", json!({"text": "Opened https://github.com/org/repo/pull/99"})).unwrap();

        let archived = store
            .handle_pr_merged(Some("https://github.com/org/repo/pull/99"), Some(99), None)
            .unwrap();
        assert_eq!(archived, vec![s1]);
    }

    #[test]
    fn handle_pr_merged_respects_auto_archive_setting_and_session_delete_cleans_up() {
        let store = test_store();
        let s1 = store.create_session("idle").unwrap();
        store.setting_set("github.auto_archive_on_merge", &json!(false)).unwrap();
        store
            .record_session_pr(
                s1,
                &ParsedPrUrl { url: "https://github.com/org/repo/pull/12".into(), repo: "org/repo".into(), number: 12 },
                None,
            )
            .unwrap();

        let archived = store
            .handle_pr_merged(Some("https://github.com/org/repo/pull/12"), Some(12), None)
            .unwrap();
        assert!(archived.is_empty());

        crate::session::delete(&store, s1).unwrap();
    }

    #[test]
    fn sticky_session_is_not_auto_archived_on_pr_merge() {
        let store = test_store();
        let s1 = store.create_session("idle").unwrap();
        let s2 = store.create_session("idle").unwrap();
        store.setting_set("github.auto_archive_on_merge", &json!(true)).unwrap();
        crate::session::set_sticky(&store, s1, true).unwrap();

        store
            .record_session_pr(
                s1,
                &ParsedPrUrl { url: "https://github.com/org/repo/pull/50".into(), repo: "org/repo".into(), number: 50 },
                None,
            )
            .unwrap();
        store
            .record_session_pr(
                s2,
                &ParsedPrUrl { url: "https://github.com/org/repo/pull/51".into(), repo: "org/repo".into(), number: 51 },
                None,
            )
            .unwrap();

        let archived1 = store
            .handle_pr_merged(Some("https://github.com/org/repo/pull/50"), Some(50), None)
            .unwrap();
        let archived2 = store
            .handle_pr_merged(Some("https://github.com/org/repo/pull/51"), Some(51), None)
            .unwrap();

        assert!(archived1.is_empty());
        assert_eq!(archived2, vec![s2]);
        let conn = store.connection().unwrap();
        let s1_archived: i64 = conn.query_row("SELECT archived FROM sessions WHERE id = ?1", [s1], |r| r.get(0)).unwrap();
        let s2_archived: i64 = conn.query_row("SELECT archived FROM sessions WHERE id = ?1", [s2], |r| r.get(0)).unwrap();
        assert_eq!(s1_archived, 0);
        assert_eq!(s2_archived, 1);
    }
}
