#![cfg_attr(feature = "reclaim-lab", allow(unused_imports, dead_code))]
mod app_shutdown;
mod app_update;
mod app_update_stall;
mod attention_notifications;
mod browser_frame;
#[cfg(target_os = "windows")]
mod attention_notifications_windows;
mod attention_toast;
mod channel_secret_store;
mod clipboard_image;
mod content_surface;
mod host_bridge;
mod idle_sleep_guard;
mod memory_pressure;
mod pet_overlay;
mod pty_host;
mod pty_tui;
#[cfg(feature = "reclaim-lab")]
mod reclaim_lab;
mod reveal_in_file_manager;
mod save_user_file;
mod screen_capture;
mod tray_quota;
mod webview_inspection;

use std::sync::atomic::{AtomicBool, Ordering};

use attention_notifications::AttentionNotificationState;
use browser_frame::{
    browser_frame_delivery_ack, browser_frame_stream_close, browser_frame_stream_open,
    BrowserFrameState,
};
use app_shutdown::{ShutdownState, ShutdownTrigger};
use app_update::AppUpdateState;
use host_bridge::{
    host_is_running, host_request, host_start, host_stop, host_update_subscriptions,
    HostBridgeState,
};
use pet_overlay::{
    pet_overlay_hide, pet_overlay_show, pet_overlay_toggle, raise_main_window, show_main_window,
};
use pty_host::{pty_close, pty_close_all, pty_open, pty_resize, pty_write, PtyHostState};
use pty_tui::{pty_open_remote_tui, pty_open_tui};
use tray_quota::{
    tray_quota_hide, tray_quota_open_piwin, tray_quota_resize, tray_quota_set_visible,
    TrayQuotaState,
};
use tauri::{Manager, WindowEvent};

#[cfg(any(feature = "reclaim-lab", feature = "content-surface-child"))]
pub(crate) fn validate_lab_report_path(
    raw_path: &str,
    isolated_root: impl FnOnce() -> Result<std::path::PathBuf, String>,
) -> Result<std::path::PathBuf, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("report path must be non-empty".to_string());
    }
    let target = std::path::PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err("report path must be absolute".to_string());
    }
    if target.components().any(|c| {
        matches!(
            c,
            std::path::Component::ParentDir | std::path::Component::CurDir
        )
    }) {
        return Err("report path must not contain relative traversal components".to_string());
    }
    let mut allowed_roots = Vec::new();
    for tmp_root in ["/tmp", "/private/tmp"] {
        if let Ok(canon) = std::path::Path::new(tmp_root).canonicalize() {
            allowed_roots.push(canon);
        }
    }
    if !target.starts_with("/tmp") && !target.starts_with("/private/tmp") {
        let root = isolated_root()?;
        if root
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("isolated PIWIN_ROOT must not contain '..'".to_string());
        }
        let canon_root = root.canonicalize().unwrap_or(root);
        allowed_roots.push(canon_root);
    }
    let mut probe = target.as_path();
    while !probe.exists() {
        probe = probe
            .parent()
            .ok_or_else(|| "report path has no existing ancestor".to_string())?;
    }
    let canon_ancestor = probe
        .canonicalize()
        .map_err(|err| format!("failed to canonicalize report ancestor: {err}"))?;
    if !allowed_roots
        .iter()
        .any(|allowed| canon_ancestor.starts_with(allowed))
    {
        return Err("report path must stay under /tmp or PIWIN_ROOT".to_string());
    }
    Ok(target)
}

#[cfg(feature = "reclaim-lab")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    browser_frame::register_resource_protocol(
        piwin_artifact_webview::register_artifact_documents(tauri::Builder::default()),
    )
    .plugin(tauri_plugin_shell::init())
    .manage(HostBridgeState::default())
    .manage(PtyHostState::default())
    .manage(ShutdownState::default())
    .manage(reclaim_lab::ReclaimLabState::default())
    .invoke_handler(tauri::generate_handler![
        host_start,
        host_stop,
        host_request,
        host_update_subscriptions,
        host_is_running,
        piwin_artifact_webview::artifact_document_put,
        reclaim_lab::lab_get_config,
        reclaim_lab::lab_sample_snapshot,
        reclaim_lab::lab_purge_content_webview,
        reclaim_lab::lab_reload_content_webview,
        reclaim_lab::lab_close_content_webview,
        reclaim_lab::lab_create_content_webview,
        reclaim_lab::lab_emit_to_content,
        reclaim_lab::lab_emit_to_shell,
        reclaim_lab::lab_write_report,
        reclaim_lab::lab_exit_app,
    ])
    .setup(|application| {
        piwin_artifact_webview::install_artifact_bridge(application.handle())?;
        reclaim_lab::setup_lab_window(application)?;
        Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building piwin reclaim lab")
    .run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_shutdown::run_terminal_teardown_blocking(app_handle);
        }
    });
}

#[cfg(all(feature = "content-surface-child", not(feature = "reclaim-lab")))]
fn register_invoke_handler(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.invoke_handler(tauri::generate_handler![
        host_start,
        host_stop,
        host_request,
        host_update_subscriptions,
        browser_frame_stream_open,
        browser_frame_delivery_ack,
        browser_frame_stream_close,
        host_is_running,
        pty_open,
        pty_open_tui,
        pty_open_remote_tui,
        pty_write,
        pty_resize,
        pty_close,
        pty_close_all,
        pet_overlay_show,
        pet_overlay_hide,
        pet_overlay_toggle,
        tray_quota_set_visible,
        tray_quota_hide,
        tray_quota_resize,
        tray_quota_open_piwin,
        piwin_artifact_webview::artifact_document_put,
        show_main_window,
        reveal_in_file_manager::reveal_in_file_manager,
        reveal_in_file_manager::path_exists_locally,
        reveal_in_file_manager::open_prompt_file_in_editor,
        save_user_file::copy_local_file,
        save_user_file::write_saved_file,
        memory_pressure::purge_webview_memory,
        memory_pressure::ack_memory_sample,
        memory_pressure::memory_observability_snapshot,
        memory_pressure::recycle_webview_process,
        content_surface::content_unit_mount,
        content_surface::content_unit_set_bounds,
        content_surface::content_unit_set_visibility,
        content_surface::content_unit_focus,
        content_surface::content_unit_focus_info,
        content_surface::content_unit_update_protection,
        content_surface::content_unit_commit_checkpoint,
        content_surface::content_unit_release,
        content_surface::content_unit_recreate,
        content_surface::content_unit_report_restore,
        content_surface::content_unit_snapshot,
        content_surface::content_unit_inject_termination,
        content_surface::stage2_lab::stage2_get_config,
        content_surface::stage2_lab::stage2_process_inventory,
        content_surface::stage2_lab::stage2_write_report,
        content_surface::stage2_lab::stage2_trigger_graceful_close,
        webview_inspection::webview_inspection,
        attention_notifications::attention_capabilities,
        attention_notifications::attention_authorization_status,
        attention_notifications::attention_request_authorization,
        attention_notifications::attention_deliver,
        attention_notifications::attention_remove_delivered,
        attention_notifications::attention_take_pending_activation,
        attention_notifications::attention_open_system_settings,
        app_update::app_update_check,
        app_update::app_update_pending,
        app_update::app_update_install,
        channel_secret_store::desktop_secret_read,
        channel_secret_store::desktop_secret_write,
        channel_secret_store::desktop_secret_clear,
        clipboard_image::image_write_clipboard,
        screen_capture::screen_capture_capabilities,
        screen_capture::screen_capture_authorization_status,
        screen_capture::screen_capture_request_authorization,
        screen_capture::screen_capture_open_system_settings,
        screen_capture::screen_capture_restart_app,
        screen_capture::screen_capture_set_shortcut_enabled,
        screen_capture::screen_capture_take,
        screen_capture::screen_capture_read,
        screen_capture::overlay::screen_capture_overlay_image,
        screen_capture::overlay::screen_capture_overlay_ready,
        screen_capture::overlay::screen_capture_overlay_finish,
        screen_capture::overlay::screen_capture_overlay_pin,
        screen_capture::overlay::screen_capture_overlay_cancel,
        screen_capture::pin::screen_capture_pin,
        screen_capture::pin::screen_capture_pin_image,
        screen_capture::pin::screen_capture_pin_close
    ])
}

#[cfg(not(any(feature = "reclaim-lab", feature = "content-surface-child")))]
fn register_invoke_handler(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.invoke_handler(tauri::generate_handler![
        host_start,
        host_stop,
        host_request,
        host_update_subscriptions,
        browser_frame_stream_open,
        browser_frame_delivery_ack,
        browser_frame_stream_close,
        host_is_running,
        pty_open,
        pty_open_tui,
        pty_open_remote_tui,
        pty_write,
        pty_resize,
        pty_close,
        pty_close_all,
        pet_overlay_show,
        pet_overlay_hide,
        pet_overlay_toggle,
        tray_quota_set_visible,
        tray_quota_hide,
        tray_quota_resize,
        tray_quota_open_piwin,
        piwin_artifact_webview::artifact_document_put,
        show_main_window,
        reveal_in_file_manager::reveal_in_file_manager,
        reveal_in_file_manager::path_exists_locally,
        reveal_in_file_manager::open_prompt_file_in_editor,
        save_user_file::copy_local_file,
        save_user_file::write_saved_file,
        memory_pressure::purge_webview_memory,
        memory_pressure::ack_memory_sample,
        memory_pressure::memory_observability_snapshot,
        memory_pressure::recycle_webview_process,
        content_surface::content_unit_mount,
        content_surface::content_unit_set_bounds,
        content_surface::content_unit_set_visibility,
        content_surface::content_unit_focus,
        content_surface::content_unit_focus_info,
        content_surface::content_unit_update_protection,
        content_surface::content_unit_commit_checkpoint,
        content_surface::content_unit_release,
        content_surface::content_unit_recreate,
        content_surface::content_unit_report_restore,
        content_surface::content_unit_snapshot,
        webview_inspection::webview_inspection,
        attention_notifications::attention_capabilities,
        attention_notifications::attention_authorization_status,
        attention_notifications::attention_request_authorization,
        attention_notifications::attention_deliver,
        attention_notifications::attention_remove_delivered,
        attention_notifications::attention_take_pending_activation,
        attention_notifications::attention_open_system_settings,
        app_update::app_update_check,
        app_update::app_update_pending,
        app_update::app_update_install,
        channel_secret_store::desktop_secret_read,
        channel_secret_store::desktop_secret_write,
        channel_secret_store::desktop_secret_clear,
        clipboard_image::image_write_clipboard,
        screen_capture::screen_capture_capabilities,
        screen_capture::screen_capture_authorization_status,
        screen_capture::screen_capture_request_authorization,
        screen_capture::screen_capture_open_system_settings,
        screen_capture::screen_capture_restart_app,
        screen_capture::screen_capture_set_shortcut_enabled,
        screen_capture::screen_capture_take,
        screen_capture::screen_capture_read,
        screen_capture::overlay::screen_capture_overlay_image,
        screen_capture::overlay::screen_capture_overlay_ready,
        screen_capture::overlay::screen_capture_overlay_finish,
        screen_capture::overlay::screen_capture_overlay_pin,
        screen_capture::overlay::screen_capture_overlay_cancel,
        screen_capture::pin::screen_capture_pin,
        screen_capture::pin::screen_capture_pin_image,
        screen_capture::pin::screen_capture_pin_close
    ])
}

#[cfg(not(feature = "reclaim-lab"))]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = browser_frame::register_resource_protocol(
        piwin_artifact_webview::register_artifact_documents(tauri::Builder::default()),
    )
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_websocket::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(HostBridgeState::default())
        .manage(BrowserFrameState::default())
        .manage(PtyHostState::default())
        .manage(ShutdownState::default())
        .manage(content_surface::ContentSurfaceState::default())
        .manage(AttentionNotificationState::default())
        .manage(AppUpdateState::default())
        .manage(screen_capture::ScreenCaptureState::default())
        .manage(TrayQuotaState::default());
    register_invoke_handler(builder)
        .setup(|application| {
            piwin_artifact_webview::install_artifact_bridge(application.handle())?;
            #[cfg(feature = "content-surface-child")]
            {
                content_surface::spawn_termination_watcher(application.handle().clone());
                if content_surface::is_stage2_lab_mode() {
                    content_surface::setup_stage2_lab_window(application)?;
                    return Ok(());
                }
            }
            attention_notifications::install(application.handle());
            // Remote shells need the Host awake; held for the app's lifetime.
            if let Some(guard) = idle_sleep_guard::IdleSleepGuard::acquire() {
                application.manage(guard);
            }
            // Feeds the frontend Memory Governor; no-op on unsupported platforms.
            memory_pressure::spawn_memory_pressure_monitor(application.handle().clone());
            // ADR 0097: no-op for development and shell-only builds.
            app_update::spawn_update_checks(application.handle().clone());
            screen_capture::shortcut::install(application.handle());
            tray_quota::install(application.handle());
            memory_pressure::configure_all_webviews_memory_policy(application.handle());
            // The window title is "piwin" so the Dock menu / Window list name it;
            // `hiddenTitle` (macOS) and custom chrome (Windows) keep it off the titlebar.
            if let Some(_main_window) = application.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = _main_window.set_decorations(false);
                    let _ = _main_window.set_shadow(true);
                }
            }
            // Pet overlay is created on demand (hide = destroy). A hidden
            // preference must not keep a second WebContent process resident.
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == tray_quota::TRAY_QUOTA_LABEL {
                // Tray quota popover hides on blur / close; never quits the app.
                return;
            }
            if window.label() == "pet-overlay" {
                static REAPPLYING_PET_OVERLAY_FLAGS: AtomicBool = AtomicBool::new(false);
                if matches!(event, WindowEvent::Moved(_) | WindowEvent::Focused(_)) {
                    if !REAPPLYING_PET_OVERLAY_FLAGS.swap(true, Ordering::SeqCst) {
                        let _ = window.set_always_on_top(true);
                        let _ = window.set_visible_on_all_workspaces(true);
                        REAPPLYING_PET_OVERLAY_FLAGS.store(false, Ordering::SeqCst);
                    }
                }
                // Overlay close is hide=destroy, not app quit. Missing window
                // never reaches this handler (no-op).
                return;
            }

            // Closing the capture overlay cancels that capture, never the app.
            if window.label() == screen_capture::overlay::OVERLAY_LABEL {
                return;
            }

            // Screenshot pins are reference windows; closing one must not quit.
            if screen_capture::pin::is_pin_window_label(window.label()) {
                static REAPPLYING_PIN_FLAGS: AtomicBool = AtomicBool::new(false);
                if matches!(event, WindowEvent::Moved(_) | WindowEvent::Focused(_)) {
                    if !REAPPLYING_PIN_FLAGS.swap(true, Ordering::SeqCst) {
                        let _ = window.set_always_on_top(true);
                        let _ = window.set_visible_on_all_workspaces(true);
                        REAPPLYING_PIN_FLAGS.store(false, Ordering::SeqCst);
                    }
                }
                return;
            }

            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            let application = window.app_handle().clone();
            if app_shutdown::is_teardown_complete(&application) {
                return;
            }
            api.prevent_close();
            app_shutdown::begin_graceful_shutdown(
                application,
                ShutdownTrigger::CloseWindow(window.clone()),
            );
        })
        .build(tauri::generate_context!())
        .expect("error while building piwin desktop")
        .run(|app_handle, event| match event {
            // app.exit(), last window destroyed, platform quit routed through
            // the event loop: hold it until the Host sidecar is reaped.
            tauri::RunEvent::ExitRequested { code, api, .. } => {
                if app_shutdown::is_teardown_complete(app_handle) {
                    return;
                }
                api.prevent_exit();
                app_shutdown::begin_graceful_shutdown(
                    app_handle.clone(),
                    ShutdownTrigger::ExitApp(code.unwrap_or(0)),
                );
            }
            // macOS Dock Quit / Cmd+Q go through `terminate:` and arrive here
            // without an ExitRequested; this is the last chance to stop the Host.
            tauri::RunEvent::Exit => app_shutdown::run_terminal_teardown_blocking(app_handle),
            // macOS Dock icon click. The floating pet-overlay is always "visible"
            // (and skip_taskbar), so has_visible_windows is often true even when
            // the main window is minimized or buried — always raise main.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                let _ = raise_main_window(app_handle);
            }
            _ => {}
        });
}
