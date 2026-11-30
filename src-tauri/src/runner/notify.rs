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
                if let Err(error) = window.show().and_then(|_| window.set_focus()) { eprintln!("Could not focus BentoBox: {error}"); }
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

#[cfg(target_os = "macos")]
fn send(context: Context, harness: &str, operation: &str) {
    use mac_notification_sys::{MainButton, Notification, NotificationResponse, send_notification};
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

#[cfg(target_os = "linux")]
fn send(context: Context, harness: &str, operation: &str) {
    let mut notification = notify_rust::Notification::new();
    notification.appname("BentoBox").summary("Permission requested").body(&format!("{harness}: {operation}")).action("default", "Open");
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
}
