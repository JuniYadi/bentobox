// @adr ADR-0095.D3
//! Minimal Atlassian Document Format (ADF) to Markdown converter for Jira REST API v3.

use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdfRenderResult {
    pub markdown: String,
    pub simplified: bool,
}

/// Convert a Jira v3 ADF document (or plain string fallback for v2/Data Center) to Markdown.
pub fn render_description(value: Option<&Value>) -> AdfRenderResult {
    let Some(val) = value else {
        return AdfRenderResult { markdown: String::new(), simplified: false };
    };
    if let Some(s) = val.as_str() {
        return AdfRenderResult { markdown: s.to_string(), simplified: false };
    }
    let mut simplified = false;
    let out = render_node(val, 0, &mut simplified).trim().to_string();
    AdfRenderResult { markdown: out, simplified }
}

fn render_children(node: &Value, depth: usize, simplified: &mut bool, sep: &str) -> String {
    let Some(content) = node.get("content").and_then(Value::as_array) else {
        return String::new();
    };
    content
        .iter()
        .map(|child| render_node(child, depth, simplified))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(sep)
}

fn apply_marks(mut text: String, node: &Value) -> String {
    let Some(marks) = node.get("marks").and_then(Value::as_array) else {
        return text;
    };
    for mark in marks {
        let kind = mark.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "code" => text = format!("`{text}`"),
            "strong" => text = format!("**{text}**"),
            "em" => text = format!("*{text}*"),
            "strike" => text = format!("~~{text}~~"),
            "link" => {
                if let Some(href) = mark.get("attrs").and_then(|a| a.get("href")).and_then(Value::as_str) {
                    text = format!("[{text}]({href})");
                }
            }
            _ => {}
        }
    }
    text
}

fn render_node(node: &Value, depth: usize, simplified: &mut bool) -> String {
    let kind = node.get("type").and_then(Value::as_str).unwrap_or("");
    match kind {
        "doc" => render_children(node, depth, simplified, "\n\n"),
        "paragraph" => render_children(node, depth, simplified, ""),
        "text" => {
            let raw = node.get("text").and_then(Value::as_str).unwrap_or("").to_string();
            apply_marks(raw, node)
        }
        "hardBreak" => "\n".to_string(),
        "rule" => "---".to_string(),
        "heading" => {
            let level = node.get("attrs").and_then(|a| a.get("level")).and_then(Value::as_u64).unwrap_or(2).clamp(1, 6);
            let hashes = "#".repeat(level as usize);
            format!("{hashes} {}", render_children(node, depth, simplified, ""))
        }
        "bulletList" => {
            let indent = "  ".repeat(depth);
            node.get("content")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .map(|item| format!("{indent}- {}", render_node(item, depth + 1, simplified)))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_default()
        }
        "orderedList" => {
            let indent = "  ".repeat(depth);
            node.get("content")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .enumerate()
                        .map(|(i, item)| format!("{indent}{}. {}", i + 1, render_node(item, depth + 1, simplified)))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_default()
        }
        "listItem" => render_children(node, depth, simplified, "\n"),
        "blockquote" => {
            render_children(node, depth, simplified, "\n")
                .lines()
                .map(|l| format!("> {l}"))
                .collect::<Vec<_>>()
                .join("\n")
        }
        "codeBlock" => {
            let lang = node
                .get("attrs")
                .and_then(|a| a.get("language"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let body = render_children(node, depth, simplified, "");
            format!("```{lang}\n{body}\n```")
        }
        "inlineCard" | "blockCard" => {
            *simplified = true;
            node.get("attrs")
                .and_then(|a| a.get("url"))
                .and_then(Value::as_str)
                .map(|u| format!("[{u}]({u})"))
                .unwrap_or_else(|| "[link]".to_string())
        }
        "mention" => node
            .get("attrs")
            .and_then(|a| a.get("text"))
            .and_then(Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_else(|| "@user".to_string()),
        "emoji" => node
            .get("attrs")
            .and_then(|a| a.get("shortName"))
            .and_then(Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_default(),
        "table" => {
            *simplified = true;
            render_children(node, depth, simplified, "\n")
        }
        "tableRow" => render_children(node, depth, simplified, " | "),
        "tableHeader" | "tableCell" => render_children(node, depth, simplified, " "),
        "panel" | "expand" | "nestedExpand" => {
            *simplified = true;
            render_children(node, depth, simplified, "\n")
        }
        "mediaSingle" | "mediaGroup" | "media" | "extension" | "bodiedExtension" | "inlineExtension" => {
            *simplified = true;
            format!("[{kind} omitted]")
        }
        _ => {
            if node.get("content").is_some() {
                *simplified = true;
                render_children(node, depth, simplified, " ")
            } else {
                String::new()
            }
        }
    }
}
