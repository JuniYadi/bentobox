---
adr: ADR-0039
decisions:
  D1:
    title: AI agents inspect the running app through the Tauri MCP bridge plugin, registered in debug builds only and bound to 127.0.0.1
    state: accepted
    paths: [".mcp.json", "src-tauri/Cargo.toml", "src-tauri/capabilities/**"]
    protected: false
    use_cases: []
  D2:
    title: AI agents render approved design frames through Playwright MCP on WebKit as the visual reference
    state: accepted
    paths: [".mcp.json"]
    protected: false
    use_cases: []
---

# ADR-0039: UI Inspection with Two MCP Servers

## Context
ADR-0016.D1 and ADR-0026.D2 make the HTML frames in `.design/frames` the visual reference for the UI. AI agents implement those frames, but they only read the frame source and the React code. They never see the result, so the implementation drifts from the frame in spacing, type, color and layout.

The app runs in WKWebView on macOS. `tauri-driver` doesn't support macOS. Opening the Vite server (`http://localhost:1420`) in a browser shows the frontend without the Rust backend, so IPC calls fail and screens don't match real data. An agent needs to see two things: the frame as designed, and the app as built.

## Decision
D1: Agents inspect the running app with [`@hypothesi/tauri-mcp-server`](https://github.com/hypothesi/mcp-server-tauri) and its Rust plugin `tauri-plugin-mcp-bridge`. The plugin is registered only in debug builds (`#[cfg(debug_assertions)]`), binds to `127.0.0.1`, and gets the `mcp-bridge:default` permission. Agents use it for webview screenshots, DOM snapshots, computed styles and element rectangles, interaction, and console logs.

D2: Agents open the frames in `.design/frames` with [Playwright MCP](https://playwright.dev/mcp/) using the WebKit browser, at the frame's viewport size from `.design/frames.json`. Frames are served over HTTP, because the design studio loads `frames.json` with `fetch`.

The repo's `.mcp.json` registers both servers with pinned versions, so MCP clients that read project config (such as Claude Code) load them when opened in the repo. The Playwright server defaults to the 1440×900 viewport of the main frames; agents resize it for other frames.

Matching a frame means: open the frame (D2) and the app (D1) at the same content viewport, theme and UI state; compare screenshots; for each difference, compare element rectangles and computed styles; fix the code; repeat.

## Considered Options
- **Vite in a browser with mocked IPC**: no plugin, but it isn't WKWebView and doesn't show real backend state. Rejected as the only check; still fine for quick frontend iteration.
- **WebdriverIO with the embedded WebDriver plugin** (Tauri's documented route for macOS): good for scripted E2E tests, but it isn't an MCP server, so an agent can't use it directly during implementation. Rejected for this purpose.
- **Smaller Tauri MCP projects** (`mcp-tauri-automation`, `mcp-tauri-automation-hd`, `tauri-agent-browser`): fewer tools, more moving parts, or unverified macOS support. Rejected.
- **Chrome DevTools MCP for the frames**: richer CSS debugging, but Chromium renders differently from WKWebView. Rejected as the reference renderer; usable for one-off CSS debugging.

## Consequences
- The bridge accepts unauthenticated WebSocket connections and can run JavaScript and IPC commands. Release builds don't include it. In debug builds any local process can reach it, so inspection sessions use test data, not a real profile.
- `tauri-plugin-mcp-bridge` follows Tauri minor versions. A Tauri upgrade must upgrade the plugin too.
- Webview screenshots exclude the native title bar and native dialogs; check those by hand.
- WebKit in Playwright is close to WKWebView but not identical. The final check is always the running app.
- The main window opens maximized (ADR-0014.D1). Before comparing, resize the window to the frame's viewport or measure the actual viewport; never assume 1280×800.
