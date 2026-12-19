use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl,
    webview::{PageLoadEvent, WebviewBuilder},
};

#[cfg(target_os = "macos")]
const SAFARI_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

#[derive(Clone, Serialize)]
struct PreviewUrlEvent {
    label: String,
    url: String,
}

/// Adjusts logical coordinates for macOS where child WebView bounds are relative
/// to the outer NSWindow frame rather than the content area below the titlebar.
/// @adr ADR-0090.D3
fn adjusted_position(window: &tauri::Window, x: f64, y: f64) -> LogicalPosition<f64> {
    #[cfg(target_os = "macos")]
    {
        let mut titlebar_h = 0.0;
        if let (Ok(outer), Ok(inner), Ok(scale)) = (
            window.outer_size(),
            window.inner_size(),
            window.scale_factor(),
        ) && scale > 0.0
        {
            titlebar_h = (outer.height.saturating_sub(inner.height) as f64) / scale;
        }
        if titlebar_h < 1.0 && window.is_decorated().unwrap_or(true) {
            titlebar_h = 30.0;
        }
        log::debug!("preview_adjusted_position x={x} y={y} titlebar_h={titlebar_h}");
        return LogicalPosition::new(x, y + titlebar_h);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        LogicalPosition::new(x, y)
    }
}

/// Validates that a preview URL uses `http` or `https`.
/// @adr ADR-0090.D1
pub fn parse_preview_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|err| format!("Invalid URL: {err}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        scheme => Err(format!("Unsupported preview URL scheme: {scheme}")),
    }
}

/// Opens or updates a persistent native child WebView inside the main window.
/// @adr ADR-0090.D1 @adr ADR-0090.D3
#[tauri::command]
pub fn preview_open(
    app: AppHandle,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = parse_preview_url(&url)?;
    if let Some(existing) = app.get_webview(&label) {
        existing
            .navigate(parsed)
            .map_err(|err| format!("Failed to navigate preview: {err}"))?;
        if width > 0.0 && height > 0.0 {
            let pos = adjusted_position(&existing.window(), x, y);
            existing
                .set_bounds(Rect {
                    position: pos.into(),
                    size: LogicalSize::new(width, height).into(),
                })
                .map_err(|err| format!("Failed to position preview: {err}"))?;
            existing
                .show()
                .map_err(|err| format!("Failed to show preview: {err}"))?;
        } else {
            existing
                .hide()
                .map_err(|err| format!("Failed to hide preview: {err}"))?;
        }
        return Ok(());
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let safe_w = width.max(1.0);
    let safe_h = height.max(1.0);
    let pos = adjusted_position(&window, x, y);
    let app_handle = app.clone();
    let label_for_event = label.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .incognito(false)
        .on_page_load(move |_webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let _ = app_handle.emit(
                    "preview:url-changed",
                    PreviewUrlEvent {
                        label: label_for_event.clone(),
                        url: payload.url().to_string(),
                    },
                );
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder.user_agent(SAFARI_USER_AGENT);
    let webview = window
        .add_child(
            builder,
            pos,
            LogicalSize::new(safe_w, safe_h),
        )
        .map_err(|err| format!("Failed to create preview webview: {err}"))?;
    if width <= 0.0 || height <= 0.0 {
        let _ = webview.hide();
    }
    Ok(())
}

/// Updates the bounds and visibility of an existing child WebView.
/// @adr ADR-0090.D3
#[tauri::command]
pub fn preview_set_bounds(
    app: AppHandle,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    if visible && width > 0.0 && height > 0.0 {
        let pos = adjusted_position(&webview.window(), x, y);
        webview
            .set_bounds(Rect {
                position: pos.into(),
                size: LogicalSize::new(width, height).into(),
            })
            .map_err(|err| format!("Failed to update preview bounds: {err}"))?;
        webview
            .show()
            .map_err(|err| format!("Failed to show preview: {err}"))?;
    } else {
        webview
            .hide()
            .map_err(|err| format!("Failed to hide preview: {err}"))?;
    }
    Ok(())
}

/// Navigates an existing child WebView to a new URL.
/// @adr ADR-0090.D1
#[tauri::command]
pub fn preview_navigate(app: AppHandle, label: String, url: String) -> Result<(), String> {
    let parsed = parse_preview_url(&url)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .navigate(parsed)
        .map_err(|err| format!("Failed to navigate preview: {err}"))
}

/// Reloads an existing child WebView.
/// @adr ADR-0090.D1
#[tauri::command]
pub fn preview_reload(app: AppHandle, label: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .reload()
        .map_err(|err| format!("Failed to reload preview: {err}"))
}

/// Navigates back in the child WebView history.
/// @adr ADR-0090.D1
#[tauri::command]
pub fn preview_go_back(app: AppHandle, label: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .eval("window.history.back()")
        .map_err(|err| format!("Failed to go back: {err}"))
}

/// Navigates forward in the child WebView history.
/// @adr ADR-0090.D1
#[tauri::command]
pub fn preview_go_forward(app: AppHandle, label: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .eval("window.history.forward()")
        .map_err(|err| format!("Failed to go forward: {err}"))
}

/// Closes and destroys an existing child WebView.
/// @adr ADR-0090.D3
#[tauri::command]
pub fn preview_close(app: AppHandle, label: String) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    webview
        .close()
        .map_err(|err| format!("Failed to close preview: {err}"))
}

#[cfg(test)]
mod preview_test {
    use super::parse_preview_url;

    #[test]
    fn accepts_http_and_https_urls() {
        assert_eq!(
            parse_preview_url("http://localhost:3000/app")
                .unwrap()
                .as_str(),
            "http://localhost:3000/app"
        );
        assert_eq!(
            parse_preview_url(" https://example.com/docs ")
                .unwrap()
                .as_str(),
            "https://example.com/docs"
        );
    }

    #[test]
    fn rejects_non_http_schemes_and_invalid_urls() {
        assert!(parse_preview_url("file:///etc/passwd").is_err());
        assert!(parse_preview_url("javascript:alert(1)").is_err());
        assert!(parse_preview_url("not a url").is_err());
    }
}
