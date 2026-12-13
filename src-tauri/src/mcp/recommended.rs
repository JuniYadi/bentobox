// @adr ADR-0085.D1
// @adr ADR-0085.D6
//! Bundled Recommended MCP servers shipped with BentoBox, reviewed and version-pinned.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct RecommendedServer {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub version: &'static str,
    pub integrity: &'static str,
    pub package_registry: &'static str,
    pub package_identifier: &'static str,
    pub transport: &'static str,
    pub command: &'static str,
    pub args: &'static [&'static str],
    pub declared_env: &'static [&'static str],
}

pub const RECOMMENDED_SERVERS: &[RecommendedServer] = &[
    RecommendedServer {
        id: "recommended:filesystem",
        name: "Filesystem",
        description: "Secure file operations with configurable access controls.",
        version: "2025.3.28",
        integrity: "sha512-recommended-filesystem-2025.3.28",
        package_registry: "npm",
        package_identifier: "@modelcontextprotocol/server-filesystem",
        transport: "stdio",
        command: "npx",
        args: &["-y", "@modelcontextprotocol/server-filesystem@2025.3.28", "."],
        declared_env: &[],
    },
    RecommendedServer {
        id: "recommended:github",
        name: "GitHub",
        description: "Repository management, issues, pull requests, and code search.",
        version: "2025.4.8",
        integrity: "sha512-recommended-github-2025.4.8",
        package_registry: "npm",
        package_identifier: "@modelcontextprotocol/server-github",
        transport: "stdio",
        command: "npx",
        args: &["-y", "@modelcontextprotocol/server-github@2025.4.8"],
        declared_env: &["GITHUB_PERSONAL_ACCESS_TOKEN"],
    },
    RecommendedServer {
        id: "recommended:memory",
        name: "Memory",
        description: "Knowledge graph-based persistent memory for agents.",
        version: "2025.4.25",
        integrity: "sha512-recommended-memory-2025.4.25",
        package_registry: "npm",
        package_identifier: "@modelcontextprotocol/server-memory",
        transport: "stdio",
        command: "npx",
        args: &["-y", "@modelcontextprotocol/server-memory@2025.4.25"],
        declared_env: &[],
    },
    RecommendedServer {
        id: "recommended:fetch",
        name: "Fetch",
        description: "Web content fetching and conversion for efficient LLM usage.",
        version: "2025.4.7",
        integrity: "sha512-recommended-fetch-2025.4.7",
        package_registry: "pypi",
        package_identifier: "mcp-server-fetch",
        transport: "stdio",
        command: "uvx",
        args: &["mcp-server-fetch==2025.4.7"],
        declared_env: &[],
    },
];
