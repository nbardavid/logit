pub mod accounts;
pub mod agent_browser;
pub mod blocks;
pub mod boat;
pub mod browser;
pub mod chat;
mod chrome;
pub mod codex;
pub mod drive;
pub mod exchange;
mod film;
pub mod git;
pub mod git_write;
pub mod ground;
pub mod host;
pub mod host_client;
pub mod login;
pub mod mcp;
pub mod naming;
pub mod pty;
pub mod quota;
pub mod remote;
pub mod report;
pub mod seen;
pub mod servers;
pub mod sessions;
pub mod store;
pub mod update;

use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime};

/// This binary's path: the app runs it with `--boat-setup` in a workspace's Setup terminal.
#[tauri::command]
fn app_exe() -> Result<String, String> {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

/// macOS' default menu, less Close Window: ⌘W belongs to the app, which closes a tab with it.
fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let sep = || PredefinedMenuItem::separator(app);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "logit",
                true,
                &[
                    &PredefinedMenuItem::about(app, None, None)?,
                    &sep()?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?,
        ],
    )
}

/// The previous app's webview data (its WebKit storage and cookies), copied under this app's
/// bundle identifier once, so the window opens as before. Copies, never moves; errors are ignored.
fn migrate_webview_data() {
    let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) else {
        return;
    };
    let (old, new) = if cfg!(debug_assertions) {
        ("dev.aimux.desktop.dev", "dev.logit.desktop.dev")
    } else {
        ("dev.aimux.desktop", "dev.logit.desktop")
    };
    let copy = |from: std::path::PathBuf, to: std::path::PathBuf| {
        if !from.exists() || to.exists() {
            return;
        }
        let done = if from.is_dir() {
            store::copy_dir(&from, &to)
        } else {
            std::fs::copy(&from, &to).map(drop)
        };
        if let Err(e) = done {
            eprintln!("logit: could not copy {}: {e}", from.display());
        }
    };
    let library = home.join("Library");
    copy(
        library.join("WebKit").join(old),
        library.join("WebKit").join(new),
    );
    let storage = library.join("HTTPStorages");
    copy(
        storage.join(format!("{old}.binarycookies")),
        storage.join(format!("{new}.binarycookies")),
    );
    copy(storage.join(old), storage.join(new));
}

pub fn run() {
    store::migrate_legacy();
    migrate_webview_data();
    store::empty_trash();
    tauri::Builder::default()
        .menu(menu)
        .setup(|app| {
            // Opaque until the page asks for bare transparency (`window_ground`).
            if let Some(window) = app.get_window("main") {
                let _ = ground::set_opaque(&window, true);
            }
            // The window opens hidden and the page shows it once painted (`reveal.ts`), so it
            // never flashes empty; this shows it anyway if the page never gets there.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.show();
                }
            });
            app.manage(chrome::Chrome::new(app.handle().clone()));
            chat::warm_histories();
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("shot", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            let header = |name: &str| {
                let value = request.headers().get(name)?;
                value.to_str().ok().map(String::from)
            };
            let (range, origin) = (header("range"), header("origin"));
            std::thread::spawn(move || {
                responder.respond(blocks::shot_response(
                    &uri,
                    range.as_deref(),
                    origin.as_deref(),
                ));
            });
        })
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(host_client::Presence::default())
        .manage(store::Store::default())
        .manage(browser::Browsers::default())
        .invoke_handler(tauri::generate_handler![
            host_client::host_status,
            host_client::host_restart,
            host_client::chat_open,
            host_client::host_answer,
            host_client::chat_send,
            host_client::chat_stop,
            host_client::term_open,
            host_client::term_write,
            host_client::term_resize,
            host_client::term_kill,
            host_client::servers_start,
            host_client::servers_stop,
            host_client::servers_list,
            servers::servers_config,
            servers::set_servers_config,
            chat::chat_history,
            chat::claude_models,
            codex::codex_models,
            login::assistant_sign_in,
            login::codex_account,
            login::codex_sign_out,
            sessions::claude_sessions,
            store::catalog,
            store::project_add,
            store::project_remove,
            store::project_open,
            store::project_update,
            store::project_set_accounts,
            store::project_set_boat,
            boat::boat_info,
            boat::boat_stop,
            boat::boat_resume,
            boat::boat_orgs,
            app_exe,
            store::catalog_reorder,
            store::workspace_create,
            store::workspace_remove,
            store::workspace_rename,
            naming::workspace_autoname,
            store::workspace_pause,
            store::chat_save,
            store::artifact_add,
            blocks::shown_image,
            report::report_get,
            report::report_list,
            store::artifact_close,
            store::artifact_seen,
            store::chat_forget,
            store::read_settings,
            store::write_setting,
            ground::window_ground,
            store::setup_status,
            store::ensure_setup_script,
            store::edit_setup_script,
            store::setup_ran,
            quota::read_quota_cache,
            quota::write_quota_cache,
            quota::fetch_claude_usage,
            accounts::accounts_list,
            accounts::account_add,
            accounts::account_remove,
            remote::devices::mobile_status,
            remote::devices::mobile_set_relay,
            remote::devices::mobile_set_awake,
            remote::devices::mobile_pair,
            remote::devices::mobile_cancel_pair,
            remote::devices::mobile_remove,
            git::git_status,
            git::git_diff,
            git::git_branches,
            git::pr_view,
            git::pr_view_url,
            git_write::git_stage,
            git_write::git_unstage,
            git_write::git_discard,
            git_write::git_push,
            git_write::git_branch,
            git_write::git_checkout,
            git_write::pr_merge,
            git_write::pr_merge_url,
            browser::browser_show,
            browser::browser_bounds,
            browser::browser_hide,
            browser::browser_hide_all,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_navigate,
            browser::browser_reload,
            browser::browser_size,
            drive::browser_drive,
            chrome::page_ready,
            chrome::page_show,
            chrome::page_space,
            chrome::page_hide,
            chrome::page_input,
            browser::browser_close,
            browser::browser_close_many,
            update::update_check,
            update::update_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                chrome::of(app).leave();
            }
        });
}
