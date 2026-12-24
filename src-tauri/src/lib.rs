use tauri::Manager;
pub mod agent;
pub mod attachments;
pub mod db;
pub mod favorites;
pub mod harness_paths;
pub mod harness_update;
pub mod atlassian;
pub mod github;
pub mod auth;
pub mod workspace;
pub mod usage;
pub mod pricing;
pub mod handoff;
pub mod session;
pub mod settings;
pub mod runner;
pub mod mcp;
pub mod preview;
pub mod skills;
pub mod teams;
pub mod terminal;
#[cfg(unix)]
pub mod shell_env;

pub mod project;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Creates a `Command` that suppresses flashing console windows for background
/// subprocesses on Windows.
pub(crate) fn background_command<S: AsRef<std::ffi::OsStr>>(program: S) -> std::process::Command {
    let program_ref = program.as_ref();
    log::debug!(
        "command_prepare program={}",
        db::sanitize_log_text(&program_ref.to_string_lossy())
    );
    #[allow(unused_mut)]
    let mut command = std::process::Command::new(program_ref);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Logs a sanitized summary of a completed or failed subprocess invocation.
pub(crate) fn log_command_outcome(
    command: &std::process::Command,
    elapsed: std::time::Duration,
    code: Option<i32>,
    error: Option<&str>,
) {
    let program = command.get_program().to_string_lossy();
    let args: Vec<String> = command
        .get_args()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    let summary = db::sanitize_log_text(&format!("{program} {}", args.join(" ")));
    match error {
        Some(err) => log::warn!(
            "command_failed cmd=\"{summary}\" elapsed_ms={} err=\"{}\"",
            elapsed.as_millis(),
            db::sanitize_log_text(err)
        ),
        None if code == Some(0) => log::info!(
            "command_ok cmd=\"{summary}\" code=0 elapsed_ms={}",
            elapsed.as_millis()
        ),
        None => log::warn!(
            "command_nonzero cmd=\"{summary}\" code={:?} elapsed_ms={}",
            code,
            elapsed.as_millis()
        ),
    }
}
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(unix)]
    shell_env::import_login_shell_path();
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: None,
                    }),
                    #[cfg(debug_assertions)]
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                ])
                .level(log::LevelFilter::Info)
                .level_for(
                    "bentobox_lib",
                    if cfg!(debug_assertions) {
                        log::LevelFilter::Debug
                    } else {
                        log::LevelFilter::Info
                    },
                )
                .max_file_size(5_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .format(|out, message, record| {
                    let sanitized = db::sanitize_log_text(&message.to_string());
                    out.finish(format_args!(
                        "[{}][{}] {}",
                        record.level(),
                        record.target(),
                        sanitized
                    ))
                })
                .build(),
        )
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = db::resolve_db_path(
                &data_dir,
                cfg!(debug_assertions),
                std::env::var("BENTOBOX_DB_PATH").ok().as_deref(),
            );
            if let Some(parent) = db_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let store = db::Store::open(db_path).map_err(std::io::Error::other)?;
            let audit_path = mcp::audit::resolve_audit_db_path(&data_dir, cfg!(debug_assertions));
            let audit_store = mcp::audit::AuditStore::open(audit_path).map_err(std::io::Error::other)?;
            let retention_days = mcp::default_audit_retention_days(&store);
            let _ = audit_store.prune(retention_days, mcp::audit::MAX_AUDIT_ROWS);
            let mut runner = runner::Runner::new(store.clone(), app.handle().clone());
            runner.set_data_dir(data_dir.clone());
            runner.set_audit(audit_store.clone());
            runner.recover().map_err(std::io::Error::other)?;
            app.manage(runner);
            app.manage(store);
            app.manage(audit_store);
            app.manage(skills::SkillLibrary::new(data_dir.clone()));
            pricing::set_data_dir(data_dir.clone());
            pricing::spawn_background(app.handle().clone());
            app.manage(terminal::Terminals::default());
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            // ADR-0039.D1: AI UI inspection bridge, debug builds only, localhost only.
            #[cfg(debug_assertions)]
            app.handle().plugin(
                tauri_plugin_mcp_bridge::Builder::new()
                    .bind_address("127.0.0.1")
                    .build(),
            )?;
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            terminal::terminal_ssh_hosts,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            agent::list_detected_harnesses,
            attachments::attachment_stats,
            attachments::attachment_read_image,
            attachments::attachment_read_clipboard,
            attachments::attachment_save_paste,
            attachments::attachment_read_paste,
            agent::agent_list_models,
            agent::agent_cached_models,
            favorites::favorites_list,
            favorites::favorite_add,
            favorites::favorite_remove,
            harness_paths::harness_settings_list,
            harness_paths::harness_path_set,
            harness_paths::harness_path_clear,
            harness_update::harness_check_updates,
            harness_update::harness_install_options,
            harness_update::harness_install_run,
            auth::auth_status,
            auth::auth_login,
            auth::auth_logout,
            workspace::create_worktree,
            workspace::list_worktrees,
            workspace::worktree_disk_usage,
            workspace::list_session_worktrees,
            workspace::adoption::worktree_adoption_candidates,
            workspace::adoption::adopt_worktree,
            workspace::remove_worktree,
            handoff::render_handoff,
            atlassian::atlassian_get_status,
            atlassian::atlassian_test_connection,
            atlassian::atlassian_save_credentials,
            atlassian::atlassian_disconnect,
            atlassian::atlassian_fetch_project_statuses,
            atlassian::atlassian_search_issues,
            atlassian::atlassian_get_issue_detail,
            atlassian::atlassian_open_url,
            github::gh_check_status,
            github::gh_list_issues,
            github::gh_list_prs,
            project::project_add,
            project::project_list,
            project::project_remove,
            project::project_sessions,
            project::project_unassigned_sessions,
            project::project_tree,
            project::project_reorder,
            settings::settings_get_all,
            settings::settings_get,
            settings::settings_set,
            session::session_propose_plan,
            session::session_spawn_subagent,
            session::session_revise_plan,
            session::session_set_harness,
            session::session_approve_plan,
            session::session_reject_plan,
            session::session_task_transition,
            session::session_get_plan,
            session::session_cancel_plan,
            session::session_accept_plan,
            session::session_create,
            session::session_list,
            session::session_set_worktree,
            session::session_set_concise,
            session::session_set_model,
            session::session_set_effort,
            session::session_set_team,
            runner::runner_running_count,
            runner::notify_runnable_command,
            runner::runner_running_team_status,
            teams::teams_list,
            teams::teams_upsert,
            teams::teams_delete,
            teams::teams_set_default,
            teams::teams_generate_preview,
            teams::teams_apply_generated,
            runner::runner_start,
            runner::runner_stop,
            runner::runner_respond_permission,
            runner::permissions::permission_rules_list,
            runner::permissions::permission_rule_add,
            runner::permissions::permission_rule_delete,
            runner::permissions::permission_rule_update_shell_operators,
            runner::permissions::permission_history_list,
            runner::permissions::permission_history_clear,
            runner::runner_send,
            runner::runner_allow_subagent_targets,
            runner::runner_set_mode,
            runner::runner_set_model,
            runner::runner_set_effort,
            db::db_append_event,
            db::db_events,
            db::db_set_capability,
            usage::record_session_usage,
            usage::get_session_usage,
            usage::get_account_quota,
            usage::get_usage_ledger,
            pricing::pricing_status,
            pricing::pricing_refresh,
            db::db_capability,
            session::session_search,
            session::session_rename,
            session::session_archive,
            session::session_set_sticky,
            session::session_delete,
            github::gh_get_detail,
            github::gh_item_action,
            github::gh_workspace_status,
            github::gh_repo_name,
            github::gh_merge_pr,
            github::gh_handle_pr_merged,
            github::gh_sync_open_session_prs,
            github::gh_repo_merge_methods,
            github::gh_pr_diff,
            runner::workspace_prune_worktrees,
            runner::updater_check_beta,
            runner::updater_relaunch,
            runner::workspace_prune_candidates,
            workspace::open_worktree_in_editor,
            workspace::worktree_editor_available,
            mcp::mcp_sync_registry,
            mcp::mcp_list_catalog,
            mcp::mcp_list_installed,
            mcp::mcp_install_server,
            mcp::mcp_approve_server,
            mcp::mcp_inspect_server,
            mcp::mcp_set_tool_enabled,
            mcp::mcp_set_scope,
            mcp::mcp_uninstall_server,
            mcp::mcp_audit_query,
            mcp::mcp_audit_stats,
            mcp::mcp_audit_count_to_prune,
            mcp::mcp_audit_prune,
            skills::skills_list,
            skills::skills_get,
            skills::skills_save,
            skills::skills_delete,
            skills::skills_catalog_search,
            skills::skills_catalog_install,
            skills::skills_harness_compatibility,
            runner::runner_reset_model,
            settings::project_settings_get,
            settings::project_settings_set,
            workspace::worktree_diff_command,
            workspace::list_dir,
            workspace::read_file_preview,
            workspace::read_file_editable,
            workspace::write_file,
            workspace::read_file_head,
            workspace::search_files,
            workspace::merge_worktree_command,
            workspace::discard_worktree_with_backup,
            workspace::get_repo_branch,
            workspace::worktree_source_preview,
            runner::runner_retry,
            session::session_plan_goal,
            session::fork::session_fork_from_branch,
            handoff::dispatch::handoff_preview,
            handoff::dispatch::handoff_dispatch,
            handoff::dispatch::handoff_changed_files,
            workspace::git::git_status_command,
            workspace::git::git_file_diff_command,
            workspace::git::git_stage_file_command,
            workspace::git::git_unstage_file_command,
            workspace::git::git_stage_all_command,
            workspace::git::git_unstage_all_command,
            workspace::git::git_apply_hunk_command,
            workspace::git::git_discard_file_command,
            workspace::git::git_discard_all_command,
            workspace::git::git_commit_command,
            workspace::git::git_undo_last_commit_command,
            workspace::git::git_list_branches_command,
            workspace::git::git_checkout_branch_command,
            workspace::git::git_create_branch_command,
            workspace::git::git_fetch_command,
            workspace::git::git_pull_command,
            workspace::git::git_push_command,
            workspace::git::git_resolve_conflict_command,
            workspace::git::git_abort_operation_command,
            workspace::git::git_continue_operation_command,
            workspace::git::git_log_graph_command,
            workspace::git::git_commit_detail_command,
            workspace::git::git_commit_file_diff_command,
            preview::preview_open,
            preview::preview_set_bounds,
            preview::preview_navigate,
            preview::preview_reload,
            preview::preview_go_back,
            preview::preview_go_forward,
            preview::preview_close
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<runner::Runner>().shutdown();
                app.state::<terminal::Terminals>().shutdown();
            }
        });
}
