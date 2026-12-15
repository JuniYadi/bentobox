---
adr: ADR-0090
decisions:
  D1:
    title: Render in-app web previews in the right panel using a native Tauri child WebView (WKWebView on macOS) instead of an iframe
    state: accepted
    paths: ["src-tauri/Cargo.toml", "src-tauri/src/lib.rs", "src-tauri/src/preview.rs", "src/components/layout/RightPanel.tsx", "src/features/right-panel/**", "src/features/preview/**"]
    protected: false
    use_cases: []
  D2:
    title: Open non-GitHub URLs from agent replies in a right-panel preview tab on click, with a right-click context menu option to open in the external browser
    state: accepted
    paths: ["src/components/markdown/Markdown.tsx", "src/components/layout/RightPanel.tsx", "src/features/right-panel/**", "src/features/preview/**"]
    protected: false
    use_cases: []
  D3:
    title: Use the default persistent WebView data store and synchronize child WebView bounds and visibility with the active right-panel tab
    state: accepted
    paths: ["src-tauri/src/**", "src/components/layout/RightPanel.tsx", "src/features/preview/**"]
    protected: false
    use_cases: []
---

# ADR-0090: In-App WebView Preview in Right Panel

Extends [ADR-0068](./0068-unified-right-panel-tabs-and-github-refresh.md) and [ADR-0081](./0081-pr-merge-session-archive-and-url-github-links.md).

## Context

Agent replies frequently include local dev-server URLs (e.g. `http://localhost:3000`) and external documentation or web links. Currently, GitHub PR/Issue links can open in the right panel ([ADR-0081](./0081-pr-merge-session-archive-and-url-github-links.md)), whereas other `http:`/`https:` URLs either leave the app for an external browser or cannot be previewed inline.

Embedding arbitrary sites via an HTML `<iframe>` is unreliable because many sites send `X-Frame-Options` or `Content-Security-Policy: frame-ancestors` headers that block framing. On the other hand, a native child WebView (`WKWebView` on macOS) runs as a top-level browser context inside the Tauri window, bypassing `iframe` restrictions while keeping memory and binary size small compared to bundling Chromium.

At the same time, some sites (such as strict OAuth flows like Sign in with Google, Passkeys, or high-friction anti-bot gates) block embedded WebViews or require full browser features, so users still need a quick escape hatch to their default browser.

## Decision

- **D1:** Enable Tauri's multi-webview support (`unstable` feature on `tauri`) and register a `preview` tab type in the right-panel tab registry. When a `preview` tab is active, a native child `Webview` (`WKWebView` on macOS, `WebView2` on Windows, `WebKitGTK` on Linux) is attached to the main window and positioned to match the right-panel viewport container.
- **D2:** Intercept `http:`/`https:` links in agent replies (`Markdown.tsx`)—excluding GitHub PR/Issue URLs routed by `ADR-0081.D2`—so left-click opens (or focuses) a `preview` tab in the right panel. Add a right-click context menu on those links (and on the preview tab toolbar) with an **"Open in External Browser"** action using `openUrl`.
- **D3:** Keep the child WebView's `incognito` flag disabled (`false`, the default) so cookies, `localStorage`, and `IndexedDB` persist in the OS data store across app restarts. Synchronize the native WebView's position, size, and visibility via `ResizeObserver` and tab-switch/panel-collapse events, hiding it when another right-panel tab is active or the panel is collapsed, and closing it when the tab is closed.

## Consequences

- **Reliable inline previews:** Local dev servers and external sites blocked from `<iframe>` embedding render directly in the right panel with native WebKit performance.
- **Persistent sessions with browser fallback:** Users stay logged in across restarts via `WKWebsiteDataStore`, and can right-click any link to open it in their external browser when encountering OAuth `disallowed_useragent` blocks or strict anti-bot checks.
- **Native overlay coordination:** Because a Tauri child `Webview` renders as a native OS view above the React DOM, overlays/modals/dropdowns overlapping the right panel must hide or yield to the child WebView while open, and `tauri`'s `unstable` feature flag is required in `src-tauri/Cargo.toml`.
- **Tests must prove:**
  - Left-clicking a non-GitHub `http:`/`https:` link in an agent reply opens a right-panel `preview` tab instead of calling `openUrl`, while GitHub PR/Issue links continue routing through `ADR-0081.D2`.
  - Right-clicking the link (or triggering the context menu action) invokes `openUrl` with the target URL.
  - Switching tabs, resizing, collapsing the right panel, or closing the `preview` tab updates or destroys the native child WebView bounds/visibility accordingly.
