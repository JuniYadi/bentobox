// @adr ADR-0095.D1
// @adr ADR-0095.D2
// @adr ADR-0095.D3
// @adr ADR-0095.D4
use super::*;
use serde_json::json;

#[test]
fn base64_encodes_basic_auth_credentials() {
    assert_eq!(base64_encode(b"juni@acme.atlassian.net:tok123"), "anVuaUBhY21lLmF0bGFzc2lhbi5uZXQ6dG9rMTIz");
    assert_eq!(auth_header(&DeploymentType::Cloud, "a@b.com", "secret"), format!("Basic {}", base64_encode(b"a@b.com:secret")));
    assert_eq!(auth_header(&DeploymentType::DataCenter, "", "pat-xyz"), "Bearer pat-xyz");
}

#[test]
fn normalize_site_url_trims_and_validates() {
    assert_eq!(normalize_site_url("https://acme.atlassian.net/ ").unwrap(), "https://acme.atlassian.net");
    assert!(normalize_site_url("acme.atlassian.net").is_err());
    assert!(normalize_site_url("").is_err());
}

#[test]
fn build_jql_handles_categories_exact_status_and_custom_jql() {
    let req = SearchIssuesRequest {
        project_key: Some("BENTO".into()),
        query: Some("keychain".into()),
        status_category: Some("active".into()),
        exact_status: None,
        assigned_to_me: Some(true),
        custom_jql: None,
        max_results: Some(25),
    };
    let jql = build_jql(&req);
    assert!(jql.contains("project = \"BENTO\""));
    assert!(jql.contains("assignee = currentUser()"));
    assert!(jql.contains("statusCategory != Done"));
    assert!(jql.contains("summary ~ \"keychain\""));

    let exact_req = SearchIssuesRequest {
        exact_status: Some("In QA".into()),
        ..req
    };
    let exact_jql = build_jql(&exact_req);
    assert!(exact_jql.contains("status = \"In QA\""));
    assert!(!exact_jql.contains("statusCategory != Done"));
}

#[test]
fn extract_unique_statuses_deduplicates_across_issue_types() {
    let payload = json!([
        { "name": "Task", "statuses": [{ "name": "Backlog" }, { "name": "In QA" }] },
        { "name": "Bug", "statuses": [{ "name": "In QA" }, { "name": "Blocked" }] }
    ]);
    assert_eq!(extract_unique_statuses(&payload), vec!["Backlog", "Blocked", "In QA"]);
}

#[test]
fn classify_http_error_distinguishes_401_and_429() {
    let auth_err = classify_http_error(401, "GET /rest/api/3/myself", "unauthorized", None);
    assert_eq!(auth_err.kind, "auth");
    assert_eq!(auth_err.status, Some(401));

    let rate_err = classify_http_error(429, "POST /rest/api/3/search/jql", "slow down", Some(30));
    assert_eq!(rate_err.kind, "rate_limited");
    assert_eq!(rate_err.retry_after_secs, Some(30));
}

#[test]
fn adf_renders_markdown_and_flags_simplified_blocks() {
    let doc = json!({
        "type": "doc",
        "content": [
            {
                "type": "paragraph",
                "content": [
                    { "type": "text", "text": "Store " },
                    { "type": "text", "text": "token", "marks": [{ "type": "code" }] }
                ]
            },
            {
                "type": "table",
                "content": [
                    {
                        "type": "tableRow",
                        "content": [
                            { "type": "tableCell", "content": [{ "type": "text", "text": "Key" }] },
                            { "type": "tableCell", "content": [{ "type": "text", "text": "Value" }] }
                        ]
                    }
                ]
            }
        ]
    });
    let res = adf::render_description(Some(&doc));
    assert!(res.markdown.contains("Store `token`"));
    assert!(res.markdown.contains("Key | Value"));
    assert!(res.simplified);
}
