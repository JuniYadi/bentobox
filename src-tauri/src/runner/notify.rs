// @adr ADR-0037.D6
use super::Runner;
use tauri::{Emitter, Manager};

#[derive(Debug, PartialEq, Eq)]
enum Action { Allow, Open, Ignore }

fn decision(focused: bool, action: &str, can_allow: bool) -> Action {
    if focused { return Action::Ignore; }
    match action {
        "allow" if can_allow => Action::Allow,
        "open" | "default" => Action::Open,
        _ => Action::Ignore,
    }
}

#[derive(Clone)]
struct Context { app: tauri::AppHandle, runner: Runner, session_id: i64, task_id: String, request_id: String, can_allow: bool }

impl Context {
    fn act(&self, action: &str) {
        match decision(false, action, self.can_allow) {
            Action::Allow => {
                if let Err(error) = self.runner.respond(self.session_id, &self.task_id, &self.request_id, "allow") {
                    if error != "permission request is not pending" && error != "task is not running" {
                        eprintln!("Could not allow permission from notification: {error}");
                    }
                }
            }
            Action::Open => if let Some(window) = self.app.get_webview_window("main") {
                if let Err(error) = window.show().and_then(|_| window.unminimize()).and_then(|_| window.set_focus()) { eprintln!("Could not focus BentoBox: {error}"); }
                if let Err(error) = self.app.emit("navigate_session", self.session_id) { eprintln!("Could not navigate to session: {error}"); }
            },
            Action::Ignore => {}
        }
    }
}

pub(super) fn dispatch(app: tauri::AppHandle, runner: Runner, session_id: i64, task_id: String, request_id: String, harness: String, operation: String, can_allow: bool) {
    let focused = match app.get_webview_window("main").map(|window| window.is_focused()) {
        Some(Ok(focused)) => focused,
        Some(Err(error)) => { eprintln!("Could not determine window focus: {error}"); return; }
        None => { eprintln!("Could not notify: main window not found"); return; }
    };
    if decision(focused, "open", can_allow) == Action::Ignore { return; }
    let context = Context { app, runner, session_id, task_id, request_id, can_allow };
    tauri::async_runtime::spawn_blocking(move || send(context, &harness, &operation));
}

fn focus_session(app: &tauri::AppHandle, session_id: i64) {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = window.show().and_then(|_| window.unminimize()).and_then(|_| window.set_focus()) {
            eprintln!("Could not focus BentoBox: {error}");
        }
        if let Err(error) = app.emit("navigate_session", session_id) {
            eprintln!("Could not navigate to session: {error}");
        }
    }
}

pub(super) fn session_status_heading(status: &str) -> Option<&'static str> {
    match status {
        "review" | "completed" => Some("Session finished"),
        "failed" => Some("Session failed"),
        _ => None,
    }
}

fn session_status_body(status: &str, reason: Option<&str>) -> String {
    if let Some(text) = reason.map(str::trim).filter(|text| !text.is_empty()) {
        return text.to_owned();
    }
    match status {
        "review" | "completed" => "Ready for review".into(),
        "failed" => "The session stopped with an error".into(),
        _ => String::new(),
    }
}

fn session_notification_title(title: Option<&str>, session_id: i64) -> String {
    title
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("Session {session_id}"))
}

fn should_notify_session_status(focused: bool, is_sub_agent: bool, status: &str) -> Option<&'static str> {
    if focused || is_sub_agent {
        return None;
    }
    session_status_heading(status)
}

pub(super) fn dispatch_session_status(
    app: tauri::AppHandle,
    session_id: i64,
    title: String,
    status: String,
    reason: Option<String>,
) {
    if session_status_heading(&status).is_none() { return; }
    let focused = match app.get_webview_window("main").map(|window| window.is_focused()) {
        Some(Ok(focused)) => focused,
        Some(Err(error)) => { eprintln!("Could not determine window focus: {error}"); return; }
        None => { eprintln!("Could not notify: main window not found"); return; }
    };
    let Some(heading) = should_notify_session_status(focused, false, &status) else { return; };
    let subtitle = session_notification_title(Some(&title), session_id);
    let body = session_status_body(&status, reason.as_deref());
    tauri::async_runtime::spawn_blocking(move || send_notice(app, session_id, heading, &subtitle, &body, "session status"));
}

pub(super) fn dispatch_runnable_command(
    app: tauri::AppHandle,
    session_id: i64,
    title: String,
    command: String,
    only_when_unfocused: bool,
) {
    if only_when_unfocused {
        let focused = match app.get_webview_window("main").map(|window| window.is_focused()) {
            Some(Ok(focused)) => focused,
            Some(Err(error)) => { eprintln!("Could not determine window focus: {error}"); return; }
            None => { eprintln!("Could not notify: main window not found"); return; }
        };
        if focused { return; }
    }
    tauri::async_runtime::spawn_blocking(move || send_notice(app, session_id, "Command ready to run", &title, &command, "command"));
}

#[cfg(target_os = "macos")]
fn send_notice(app: tauri::AppHandle, session_id: i64, heading: &str, title: &str, body: &str, label: &str) {
    use mac_notification_sys::{Notification, NotificationResponse, send_notification};
    static APPLICATION: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
    if let Err(error) = APPLICATION.get_or_init(|| mac_notification_sys::set_application(&app.config().identifier).map_err(|error| error.to_string())) {
        eprintln!("Could not set notification application: {error}");
        return;
    }
    let mut options = Notification::new();
    options.wait_for_click(true);
    match send_notification(heading, Some(title), body, Some(&options)) {
        Ok(NotificationResponse::Click) => focus_session(&app, session_id),
        Ok(_) => {},
        Err(error) => eprintln!("Could not send {label} notification: {error}"),
    }
}

#[cfg(target_os = "linux")]
fn send_notice(app: tauri::AppHandle, session_id: i64, heading: &str, title: &str, body: &str, label: &str) {
    let mut notification = notify_rust::Notification::new();
    notification.appname("BentoBox").summary(heading).body(&linux_body(title, body)).action("default", "Open");
    match notification.show() {
        Ok(handle) => handle.wait_for_action(|_| focus_session(&app, session_id)),
        Err(error) => eprintln!("Could not send {label} notification: {error}"),
    }
}

#[cfg(target_os = "windows")]
fn send_notice(app: tauri::AppHandle, session_id: i64, heading: &str, title: &str, body: &str, label: &str) {
    let mut toast = tauri_winrt_notification::Toast::new("com.juniyadi.bentobox").title(heading).text1(title).text2(body).add_button("Open", "open");
    toast = toast.on_activated(move |_| { focus_session(&app, session_id); Ok(()) });
    if let Err(error) = toast.show() { eprintln!("Could not send {label} notification: {error}"); }
}

#[cfg(target_os = "macos")]
fn send(context: Context, harness: &str, operation: &str) {
    use mac_notification_sys::{MainButton, Notification, NotificationResponse, send_notification};
    static APPLICATION: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
    if let Err(error) = APPLICATION.get_or_init(|| mac_notification_sys::set_application(&context.app.config().identifier).map_err(|error| error.to_string())) {
        eprintln!("Could not set notification application: {error}");
        return;
    }
    let mut options = Notification::new();
    options.wait_for_click(true);
    if context.can_allow { options.main_button(MainButton::SingleAction("Allow")); }
    match send_notification("Permission requested", Some(harness), operation, Some(&options)) {
        Ok(NotificationResponse::ActionButton(_)) => context.act("allow"),
        Ok(NotificationResponse::Click) => context.act("open"),
        Ok(_) => {},
        Err(error) => eprintln!("Could not send permission notification: {error}"),
    }
}

#[cfg(any(target_os = "linux", test))]
fn linux_body(harness: &str, operation: &str) -> String {
    let mut body = String::with_capacity(harness.len() + operation.len() + 2);
    for (index, text) in [harness, operation].iter().enumerate() {
        if index != 0 { body.push_str(": "); }
        for ch in text.chars() {
            match ch {
                '&' => body.push_str("&amp;"),
                '<' => body.push_str("&lt;"),
                '>' => body.push_str("&gt;"),
                '"' => body.push_str("&quot;"),
                '\'' => body.push_str("&apos;"),
                _ => body.push(ch),
            }
        }
    }
    body
}

#[cfg(target_os = "linux")]
fn send(context: Context, harness: &str, operation: &str) {
    let mut notification = notify_rust::Notification::new();
    notification.appname("BentoBox").summary("Permission requested").body(&linux_body(harness, operation)).action("default", "Open");
    if context.can_allow { notification.action("allow", "Allow"); }
    match notification.show() {
        Ok(handle) => handle.wait_for_action(|action| context.act(action)),
        Err(error) => eprintln!("Could not send permission notification: {error}"),
    }
}

#[cfg(target_os = "windows")]
fn send(context: Context, harness: &str, operation: &str) {
    let can_allow = context.can_allow;
    let mut toast = tauri_winrt_notification::Toast::new("com.juniyadi.bentobox").title("Permission requested").text1(harness).text2(operation).add_button("Open", "open");
    if can_allow { toast = toast.add_button("Allow", "allow"); }
    toast = toast.on_activated(move |action| { context.act(action.as_deref().unwrap_or("open")); Ok(()) });
    if let Err(error) = toast.show() { eprintln!("Could not send permission notification: {error}"); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permission_notification_routing() {
        // [ADR-0037.D6] Focused windows suppress notifications and only advertised permission can be allowed.
        assert_eq!(decision(true, "open", true), Action::Ignore);
        assert_eq!(decision(false, "allow", true), Action::Allow);
        assert_eq!(decision(false, "allow", false), Action::Ignore);
        assert_eq!(decision(false, "default", true), Action::Open);
        assert_eq!(decision(false, "closed", true), Action::Ignore);
    }

    #[test]
    fn permission_notification_escapes_linux_markup() {
        // [ADR-0037.D6] Agent-controlled content must remain literal in permission prompts.
        assert_eq!(linux_body("A&B", "<a href=\"x\">'open'</a>"), "A&amp;B: &lt;a href=&quot;x&quot;&gt;&apos;open&apos;&lt;/a&gt;");
        assert_eq!(linux_body("Claude", "Read café.txt"), "Claude: Read café.txt");
    }

    #[test]
    fn session_status_notification_routing() {
        assert_eq!(session_status_heading("review"), Some("Session finished"));
        assert_eq!(session_status_heading("completed"), Some("Session finished"));
        assert_eq!(session_status_heading("failed"), Some("Session failed"));
        assert_eq!(session_status_heading("running"), None);
        assert_eq!(session_status_heading("cancelled"), None);

        assert_eq!(should_notify_session_status(true, false, "review"), None);
        assert_eq!(should_notify_session_status(false, true, "completed"), None);
        assert_eq!(should_notify_session_status(false, false, "cancelled"), None);
        assert_eq!(should_notify_session_status(false, false, "review"), Some("Session finished"));
        assert_eq!(should_notify_session_status(false, false, "failed"), Some("Session failed"));
    }

    #[test]
    fn session_status_notification_formatting() {
        assert_eq!(session_notification_title(Some("  Fix bug  "), 7), "Fix bug");
        assert_eq!(session_notification_title(Some("   "), 7), "Session 7");
        assert_eq!(session_notification_title(None, 7), "Session 7");

        assert_eq!(session_status_body("review", None), "Ready for review");
        assert_eq!(session_status_body("completed", Some("  ")), "Ready for review");
        assert_eq!(session_status_body("failed", None), "The session stopped with an error");
        assert_eq!(session_status_body("failed", Some("  process exited 1 ")), "process exited 1");
    }
}
