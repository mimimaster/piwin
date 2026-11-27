//! Native authority & Tauri command bridge for recyclable Desktop content units.
//!
//! Default production builds compile the pure state machine and snapshot
//! commands without enabling `tauri/unstable`. Enabling the
//! `content-surface-child` feature activates `Window::add_child` physical
//! child-WebView creation, `-[WKWebView _close]` + `_clearWebProcessCache`
//! retirement, native focus/IME routing, and unexpected WebContent termination
//! detection.

#![cfg_attr(not(feature = "content-surface-child"), allow(dead_code, unused_imports))]

pub(crate) mod macos_webview;
#[cfg(feature = "content-surface-child")]
pub(crate) mod stage2_lab;
pub(crate) mod state;

#[cfg(feature = "content-surface-child")]
pub(crate) use stage2_lab::{
    is_stage2_lab_mode, setup_stage2_lab_window, validated_stage2_isolated_root,
};

use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
#[cfg(feature = "content-surface-child")]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State};

use crate::memory_pressure::process_rusage;

use self::macos_webview::{
    clear_peer_process_cache, focus_webview_native, invoke_wkwebview_close,
    is_process_alive_matching, now_ms, query_webview_pid, query_window_focus_info,
    wait_for_process_retirement,
};
use self::state::{
    ContentUnitAuthority, ContentUnitBounds, ContentUnitNativeSnapshot,
    ContentUnitProtectionReason, ContentUnitRestoreReceipt, ContentUnitTeardownOutcome,
    ContentUnitTeardownReceipt, TeardownAuthInput, TeardownDecision,
};

pub(crate) const EVENT_CONTENT_UNIT_TERMINATED: &str = "desktop:content-unit-terminated";
const PROCESS_RETIREMENT_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(not(target_os = "macos"))]
const TERMINATION_POLL_INTERVAL: Duration = Duration::from_millis(400);

#[derive(Clone)]
pub(crate) struct ContentSurfaceState {
    inner: Arc<Mutex<ContentUnitAuthority>>,
    watcher_kq: Arc<AtomicI32>,
}

impl Default for ContentSurfaceState {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ContentUnitAuthority::default())),
            watcher_kq: Arc::new(AtomicI32::new(-1)),
        }
    }
}

impl ContentSurfaceState {
    fn lock_authority(&self) -> Result<std::sync::MutexGuard<'_, ContentUnitAuthority>, String> {
        self.inner
            .lock()
            .map_err(|_| "content surface state poisoned".to_string())
    }

    fn notify_watcher(&self) {
        #[cfg(all(feature = "content-surface-child", target_os = "macos"))]
        {
            let kq = self.watcher_kq.load(Ordering::Acquire);
            if kq >= 0 {
                macos_webview::KqueueExitWatcher::trigger_wake(kq);
            }
        }
    }
}

/// Spawn the background liveness watcher for the active child content unit.
/// Emits `desktop:content-unit-terminated` when an active content WebView's
/// `(pid, startClock)` exits outside an intentional release.
///
/// On macOS, uses kernel `kqueue(EVFILT_PROC | NOTE_EXIT)` + `EVFILT_USER`
/// wakeup so detection is instantaneous (<2ms) and completely immune to macOS
/// App Nap `nanosleep` timer coalescing.
#[cfg(feature = "content-surface-child")]
pub(crate) fn spawn_termination_watcher(app: AppHandle) {
    let state = app.state::<ContentSurfaceState>().inner().clone();
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        {
            let Some(mut kq_watcher) = macos_webview::KqueueExitWatcher::new() else {
                eprintln!("[piwin content_surface] failed to create kqueue watcher");
                return;
            };
            state
                .watcher_kq
                .store(kq_watcher.raw_fd(), Ordering::Release);

            loop {
                let tracked = {
                    let Ok(guard) = state.lock_authority() else {
                        kq_watcher.wait_next();
                        continue;
                    };
                    if guard.transition_in_flight {
                        None
                    } else {
                        guard.active_webview_label.clone().and_then(|label| {
                            guard.active_pid.map(|pid| {
                                (label, pid, guard.active_start_clock.clone(), guard.generation)
                            })
                        })
                    }
                };

                let Some((_label, pid, start_clock, generation)) = tracked else {
                    kq_watcher.wait_next();
                    continue;
                };

                if is_process_alive_matching(pid, start_clock.as_deref()) {
                    match kq_watcher.watch_pid(pid) {
                        macos_webview::WatchPidOutcome::Watched => {
                            let exited_pid = kq_watcher.wait_next();
                            if exited_pid != Some(pid)
                                && is_process_alive_matching(pid, start_clock.as_deref())
                            {
                                continue;
                            }
                        }
                        macos_webview::WatchPidOutcome::Retry => {
                            let exited_pid =
                                kq_watcher.wait_next_with_timeout(Some(Duration::from_millis(250)));
                            if exited_pid != Some(pid)
                                && is_process_alive_matching(pid, start_clock.as_deref())
                            {
                                continue;
                            }
                        }
                        macos_webview::WatchPidOutcome::Exited => {}
                    }
                }

                let notice = {
                    let Ok(mut guard) = state.lock_authority() else {
                        continue;
                    };
                    if guard.generation != generation
                        || guard.transition_in_flight
                        || guard.active_pid != Some(pid)
                    {
                        None
                    } else if is_process_alive_matching(pid, start_clock.as_deref()) {
                        None
                    } else {
                        guard.record_termination(now_ms(), "webcontent-terminated")
                    }
                };
                if let Some(notice) = notice {
                    eprintln!(
                        "[piwin content_surface] detected termination unit={} gen={} pid={:?}",
                        notice.unit_id, notice.generation, notice.pid
                    );
                    let _ = app.emit(EVENT_CONTENT_UNIT_TERMINATED, &notice);
                }
            }
        }

        #[cfg(not(target_os = "macos"))]
        loop {
            std::thread::sleep(TERMINATION_POLL_INTERVAL);
            let tracked = {
                let Ok(guard) = state.lock_authority() else {
                    continue;
                };
                if guard.transition_in_flight {
                    None
                } else {
                    guard.active_webview_label.clone().and_then(|label| {
                        guard.active_pid.map(|pid| {
                            (label, pid, guard.active_start_clock.clone(), guard.generation)
                        })
                    })
                }
            };
            let Some((_label, pid, start_clock, generation)) = tracked else {
                continue;
            };
            if is_process_alive_matching(pid, start_clock.as_deref()) {
                continue;
            }
            let notice = {
                let Ok(mut guard) = state.lock_authority() else {
                    continue;
                };
                if guard.generation != generation || guard.transition_in_flight {
                    None
                } else {
                    guard.record_termination(now_ms(), "webcontent-terminated")
                }
            };
            if let Some(notice) = notice {
                let _ = app.emit(EVENT_CONTENT_UNIT_TERMINATED, &notice);
            }
        }
    });
}

/// Close any mounted child content WebView cleanly on app/window shutdown so
/// `wry 0.57.1`'s `retain()` does not leave orphaned `WebContent` processes.
pub(crate) fn close_all_content_units_on_shutdown(app: &AppHandle) {
    #[cfg(not(feature = "content-surface-child"))]
    {
        let _ = app;
    }
    #[cfg(feature = "content-surface-child")]
    {
        let Some(state) = app.try_state::<ContentSurfaceState>() else {
            return;
        };
        let label = {
            let Ok(mut guard) = state.lock_authority() else {
                return;
            };
            guard.transition_in_flight = true;
            guard.push_event(now_ms(), "shutdown-close", "closing active child webview");
            guard.active_webview_label.take()
        };
        if let Some(label) = label {
            if let Some(wv) = app.get_webview(&label) {
                let _ = invoke_wkwebview_close(&wv);
                let _ = wv.close();
            }
        }
    }
}

#[cfg(feature = "content-surface-child")]
fn peer_webview_for_pool_clear(app: &AppHandle, excluding_label: &str) -> Option<tauri::Webview> {
    if let Some(shell) = app.get_webview("shell") {
        if shell.label() != excluding_label {
            return Some(shell);
        }
    }
    if let Some(main_wv) = app.get_webview("main") {
        if main_wv.label() != excluding_label {
            return Some(main_wv);
        }
    }
    app.webviews()
        .into_values()
        .find(|wv| wv.label() != excluding_label)
}

#[cfg(feature = "content-surface-child")]
fn find_shared_protected_labels(
    app: &AppHandle,
    target_label: &str,
    target_pid: i32,
    target_start_clock: Option<&str>,
) -> Vec<String> {
    let mut shared = Vec::new();
    for (label, wv) in app.webviews() {
        if label == target_label {
            continue;
        }
        if let Some(pid) = query_webview_pid(&wv) {
            if pid == target_pid {
                let clock_matches = match (target_start_clock, process_rusage(pid)) {
                    (Some(expected), Some(r)) => r.start_clock.to_string() == expected,
                    _ => true,
                };
                if clock_matches {
                    shared.push(label);
                }
            }
        }
    }
    shared.sort();
    shared
}

#[tauri::command]
pub(crate) async fn content_unit_snapshot(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
) -> Result<ContentUnitNativeSnapshot, String> {
    let state_clone = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (generation, label_opt) = {
            let guard = state_clone.lock_authority()?;
            (guard.generation, guard.active_webview_label.clone())
        };
        #[cfg(feature = "content-surface-child")]
        let sampled = label_opt.as_ref().and_then(|label| {
            let wv = app.get_webview(label)?;
            let pid = query_webview_pid(&wv)?;
            let ru = process_rusage(pid);
            Some((pid, ru.map(|r| r.start_clock.to_string()), ru.map(|r| r.footprint_bytes)))
        });
        #[cfg(not(feature = "content-surface-child"))]
        let sampled: Option<(i32, Option<String>, Option<u64>)> = {
            let _ = &app;
            None
        };
        let mut pid_changed = false;
        let snap = {
            let mut guard = state_clone.lock_authority()?;
            if !guard.transition_in_flight
                && guard.state != state::ContentUnitLifecycleState::Failed
                && guard.generation == generation
                && guard.active_webview_label == label_opt
            {
                if let Some((pid, clock, fp)) = sampled {
                    pid_changed = guard.active_pid != Some(pid);
                    guard.active_pid = Some(pid);
                    guard.active_start_clock = clock;
                    guard.active_footprint_bytes = fp;
                }
            }
            guard.snapshot()
        };
        if pid_changed {
            state_clone.notify_watcher();
        }
        Ok(snap)
    })
    .await
    .map_err(|err| format!("content_unit_snapshot join error: {err}"))?
}

#[tauri::command]
pub(crate) fn content_unit_commit_checkpoint(
    state: State<'_, ContentSurfaceState>,
    checkpoint_id: String,
) -> Result<ContentUnitNativeSnapshot, String> {
    if checkpoint_id.trim().is_empty() {
        return Err("checkpointId must be non-empty".to_string());
    }
    let mut guard = state.lock_authority()?;
    guard.commit_checkpoint(checkpoint_id, now_ms());
    Ok(guard.snapshot())
}

#[tauri::command]
pub(crate) fn content_unit_update_protection(
    state: State<'_, ContentSurfaceState>,
    reasons: Vec<ContentUnitProtectionReason>,
) -> Result<ContentUnitNativeSnapshot, String> {
    let mut guard = state.lock_authority()?;
    guard.update_protection(reasons, now_ms());
    Ok(guard.snapshot())
}

#[tauri::command]
pub(crate) async fn content_unit_report_restore(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    #[allow(unused_mut)] mut receipt: ContentUnitRestoreReceipt,
) -> Result<ContentUnitNativeSnapshot, String> {
    let state_clone = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (generation_matches, label_opt) = {
            let guard = state_clone.lock_authority()?;
            (guard.generation == receipt.generation, guard.active_webview_label.clone())
        };
        #[cfg(feature = "content-surface-child")]
        let sampled = if generation_matches && receipt.new_pid.is_none() {
            label_opt.as_ref().and_then(|label| {
                let wv = app.get_webview(label)?;
                let pid = query_webview_pid(&wv)?;
                let ru = process_rusage(pid);
                Some((pid, ru.map(|r| r.start_clock.to_string()), ru.map(|r| r.footprint_bytes)))
            })
        } else {
            None
        };
        #[cfg(not(feature = "content-surface-child"))]
        let sampled: Option<(i32, Option<String>, Option<u64>)> = {
            let _ = (&app, generation_matches);
            None
        };

        let snap = {
            let mut guard = state_clone.lock_authority()?;
            if guard.generation != receipt.generation || guard.active_webview_label != label_opt {
                return Err(format!(
                    "stale restore receipt (got gen {}, current gen {})",
                    receipt.generation, guard.generation
                ));
            }
            let mut sampled_fp: Option<Option<u64>> = None;
            if let Some((pid, clock, fp)) = sampled {
                receipt.new_pid = Some(pid);
                receipt.new_start_clock = clock;
                sampled_fp = Some(fp);
            }
            guard.record_restore(receipt, now_ms())?;
            if let Some(fp) = sampled_fp {
                guard.active_footprint_bytes = fp;
            }
            guard.snapshot()
        };
        state_clone.notify_watcher();
        Ok(snap)
    })
    .await
    .map_err(|err| format!("content_unit_report_restore join error: {err}"))?
}

#[cfg(feature = "content-surface-child")]
async fn mount_prepared_content_unit(
    app: AppHandle,
    state_clone: ContentSurfaceState,
    url: String,
    bounds: ContentUnitBounds,
    generation: u32,
    label: String,
    stale_label: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(old_label) = stale_label {
            if let Some(wv) = app.get_webview(&old_label) {
                let _ = invoke_wkwebview_close(&wv);
                let _ = wv.close();
            }
        }
        let Some(window) = app.get_window("main") else {
            if let Ok(mut guard) = state_clone.lock_authority() {
                guard.abort_mount(now_ms(), "main window missing");
            }
            return Err("main window not found".to_string());
        };
        let separator = if url.contains('?') { '&' } else { '?' };
        let versioned_url = format!("{url}{separator}gen={generation}");
        let builder = tauri::webview::WebviewBuilder::new(
            label.clone(),
            tauri::WebviewUrl::App(versioned_url.into()),
        );
        let child = match window.add_child(
            builder,
            tauri::LogicalPosition::new(bounds.x, bounds.y),
            tauri::LogicalSize::new(bounds.width, bounds.height),
        ) {
            Ok(wv) => wv,
            Err(err) => {
                let msg = format!("add_child `{label}` failed: {err}");
                if let Ok(mut guard) = state_clone.lock_authority() {
                    guard.abort_mount(now_ms(), msg.clone());
                }
                return Err(msg);
            }
        };
        crate::memory_pressure::tune_webview_memory_policy(&child);
        let created_at_ms = now_ms();
        let pid = query_webview_pid(&child);
        let rusage = pid.and_then(process_rusage);
        if let Ok(mut guard) = state_clone.lock_authority() {
            guard.complete_mount(
                label.clone(),
                pid,
                rusage.map(|r| r.start_clock.to_string()),
                rusage.map(|r| r.footprint_bytes),
                created_at_ms,
            );
        }
        state_clone.notify_watcher();
        Ok(json!({
            "label": label,
            "generation": generation,
            "webviewCreatedAtMs": created_at_ms,
            "pid": pid,
            "startClock": rusage.map(|r| r.start_clock.to_string()),
            "footprintBytes": rusage.map(|r| r.footprint_bytes),
        }))
    })
    .await
    .map_err(|err| format!("content_unit_mount join error: {err}"))?
}

#[tauri::command]
pub(crate) async fn content_unit_mount(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    url: String,
    bounds: ContentUnitBounds,
) -> Result<Value, String> {
    #[cfg(not(feature = "content-surface-child"))]
    {
        let _ = (app, state, url, bounds);
        return Err("content-surface-child feature is disabled in this build".to_string());
    }

    #[cfg(feature = "content-surface-child")]
    {
        let state_clone = state.inner().clone();
        let started_ms = now_ms();
        let (generation, label) = {
            let mut guard = state_clone.lock_authority()?;
            if guard.active_webview_label.is_some() {
                return Err("content unit already mounted; release before mounting again".to_string());
            }
            guard.begin_mount(bounds, started_ms)?
        };

        mount_prepared_content_unit(app, state_clone, url, bounds, generation, label, None).await
    }
}

#[tauri::command]
pub(crate) fn content_unit_set_bounds(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    bounds: ContentUnitBounds,
) -> Result<(), String> {
    if !bounds.is_valid() {
        return Err("invalid bounds".to_string());
    }
    let mut guard = state.lock_authority()?;
    guard.bounds = bounds;
    let label = guard.active_webview_label.clone();
    guard.push_event(
        now_ms(),
        "bounds",
        format!("{:.0}x{:.0}@{:.0},{:.0}", bounds.width, bounds.height, bounds.x, bounds.y),
    );
    drop(guard);

    #[cfg(feature = "content-surface-child")]
    if let Some(label) = label {
        if let Some(wv) = app.get_webview(&label) {
            wv.set_position(tauri::LogicalPosition::new(bounds.x, bounds.y))
                .map_err(|err| format!("set_position failed: {err}"))?;
            wv.set_size(tauri::LogicalSize::new(bounds.width, bounds.height))
                .map_err(|err| format!("set_size failed: {err}"))?;
        }
    }
    #[cfg(not(feature = "content-surface-child"))]
    let _ = (app, label);
    Ok(())
}

#[tauri::command]
pub(crate) fn content_unit_set_visibility(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    visible: bool,
) -> Result<(), String> {
    let label = state.lock_authority()?.active_webview_label.clone();
    #[cfg(feature = "content-surface-child")]
    if let Some(label) = label {
        if let Some(wv) = app.get_webview(&label) {
            if visible {
                wv.show().map_err(|err| format!("show failed: {err}"))?;
            } else {
                wv.hide().map_err(|err| format!("hide failed: {err}"))?;
            }
        }
    }
    #[cfg(not(feature = "content-surface-child"))]
    let _ = (app, label, visible);
    Ok(())
}

#[tauri::command]
pub(crate) async fn content_unit_focus(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    target: String,
) -> Result<Value, String> {
    #[cfg(not(feature = "content-surface-child"))]
    {
        let _ = (app, state, target);
        return Err("content-surface-child feature is disabled in this build".to_string());
    }
    #[cfg(feature = "content-surface-child")]
    {
        let active_content = state.lock_authority()?.active_webview_label.clone();
        let target_label = match target.as_str() {
            "content" => active_content.ok_or_else(|| "no active content webview".to_string())?,
            other => other.to_string(),
        };
        tauri::async_runtime::spawn_blocking(move || {
            let wv = app
                .get_webview(&target_label)
                .ok_or_else(|| format!("webview `{target_label}` not found"))?;
            let focused = focus_webview_native(&wv);
            let focus_info = query_window_focus_info(&app);
            Ok(json!({
                "targetLabel": target_label,
                "focused": focused,
                "focusInfo": focus_info,
            }))
        })
        .await
        .map_err(|err| format!("content_unit_focus join error: {err}"))?
    }
}

#[tauri::command]
pub(crate) async fn content_unit_focus_info(app: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(query_window_focus_info(&app)))
        .await
        .map_err(|err| format!("content_unit_focus_info join error: {err}"))?
}

#[tauri::command]
pub(crate) async fn content_unit_release(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    generation: u32,
    checkpoint_id: String,
    manual: Option<bool>,
) -> Result<ContentUnitTeardownReceipt, String> {
    #[cfg(not(feature = "content-surface-child"))]
    {
        let _ = (app, state, generation, checkpoint_id, manual);
        return Err("content-surface-child feature is disabled in this build".to_string());
    }
    #[cfg(feature = "content-surface-child")]
    {
        let requested_at_ms = now_ms();
        let is_manual = manual.unwrap_or(false);
        let state_clone = state.inner().clone();

        tauri::async_runtime::spawn_blocking(move || {
            let (unit_id, label_opt) = {
                let guard = state_clone.lock_authority()?;
                (guard.unit_id.clone(), guard.active_webview_label.clone())
            };

            let (old_pid, old_start_clock, old_footprint, shared_labels) =
                if let Some(ref label) = label_opt {
                    if let Some(wv) = app.get_webview(label) {
                        let pid = query_webview_pid(&wv);
                        let ru = pid.and_then(process_rusage);
                        let clock = ru.map(|r| r.start_clock.to_string());
                        let fp = ru.map(|r| r.footprint_bytes);
                        let shared = match pid {
                            Some(p) => {
                                find_shared_protected_labels(&app, label, p, clock.as_deref())
                            }
                            None => Vec::new(),
                        };
                        (pid, clock, fp, shared)
                    } else {
                        (None, None, None, Vec::new())
                    }
                } else {
                    (None, None, None, Vec::new())
                };

            let decision = {
                let mut guard = state_clone.lock_authority()?;
                guard.authorize_teardown(TeardownAuthInput {
                    requested_generation: generation,
                    expected_label: label_opt.as_deref(),
                    checkpoint_id: &checkpoint_id,
                    manual: is_manual,
                    now_ms: requested_at_ms,
                    shared_protected_labels: &shared_labels,
                })
            };

            if let TeardownDecision::Deny {
                outcome,
                reasons,
                detail,
            } = decision
            {
                let receipt = ContentUnitTeardownReceipt {
                    unit_id,
                    generation,
                    checkpoint_id: Some(checkpoint_id),
                    requested_at_ms,
                    unmounted_at_ms: None,
                    webview_closed_at_ms: None,
                    wk_close_invoked: false,
                    process_cache_cleared: false,
                    old_pid,
                    old_start_clock,
                    old_footprint_bytes: old_footprint,
                    old_process_exited: false,
                    old_process_exited_at_ms: None,
                    outcome,
                    protection_reasons: reasons,
                    reason: Some(detail),
                };
                if let Ok(mut guard) = state_clone.lock_authority() {
                    guard.record_denied_teardown(receipt.clone(), now_ms());
                }
                return Ok(receipt);
            }

            let Some(label) = label_opt else {
                if let Ok(mut guard) = state_clone.lock_authority() {
                    guard.transition_in_flight = false;
                }
                return Err("authorized teardown missing active label".to_string());
            };
            let peer_wv = peer_webview_for_pool_clear(&app, &label);
            let mut wk_closed = false;
            let mut close_error: Option<String> = None;

            if let Some(wv) = app.get_webview(&label) {
                wk_closed = invoke_wkwebview_close(&wv);
                if let Err(err) = wv.close() {
                    close_error = Some(format!("webview.close failed: {err}"));
                }
            }
            let closed_at_ms = now_ms();
            let pool_cleared = peer_wv
                .as_ref()
                .map(clear_peer_process_cache)
                .unwrap_or(false);

            let (exited, exited_at_ms) = match old_pid {
                Some(pid) => wait_for_process_retirement(
                    pid,
                    old_start_clock.as_deref(),
                    PROCESS_RETIREMENT_TIMEOUT,
                ),
                None => (true, Some(closed_at_ms)),
            };

            let outcome = if close_error.is_some() {
                ContentUnitTeardownOutcome::Error
            } else if exited {
                ContentUnitTeardownOutcome::Retired
            } else {
                ContentUnitTeardownOutcome::ExitTimeout
            };

            let receipt = ContentUnitTeardownReceipt {
                unit_id,
                generation,
                checkpoint_id: Some(checkpoint_id),
                requested_at_ms,
                unmounted_at_ms: Some(requested_at_ms),
                webview_closed_at_ms: Some(closed_at_ms),
                wk_close_invoked: wk_closed,
                process_cache_cleared: pool_cleared,
                old_pid,
                old_start_clock,
                old_footprint_bytes: old_footprint,
                old_process_exited: exited,
                old_process_exited_at_ms: exited_at_ms,
                outcome,
                protection_reasons: Vec::new(),
                reason: close_error.or_else(|| {
                    if exited {
                        None
                    } else {
                        Some("old WebContent process did not exit within 5s timeout".to_string())
                    }
                }),
            };

            if let Ok(mut guard) = state_clone.lock_authority() {
                guard.complete_teardown(receipt.clone(), now_ms());
            }
            state_clone.notify_watcher();
            Ok(receipt)
        })
        .await
        .map_err(|err| format!("content_unit_release join error: {err}"))?
    }
}

#[tauri::command]
pub(crate) async fn content_unit_recreate(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
    url: String,
    bounds: Option<ContentUnitBounds>,
) -> Result<Value, String> {
    #[cfg(not(feature = "content-surface-child"))]
    {
        let _ = (app, state, url, bounds);
        return Err("content-surface-child feature is disabled in this build".to_string());
    }
    #[cfg(feature = "content-surface-child")]
    {
        let state_clone = state.inner().clone();
        let resolved_bounds = match bounds {
            Some(b) => b,
            None => state_clone.lock_authority()?.bounds,
        };
        if !resolved_bounds.is_valid() {
            return Err("invalid content unit bounds".to_string());
        }
        let started_ms = now_ms();
        let (generation, label, stale_label) = {
            let mut guard = state_clone.lock_authority()?;
            let (gen, new_label) = guard.begin_mount(resolved_bounds, started_ms)?;
            let old_label = guard.active_webview_label.take();
            guard.active_pid = None;
            guard.active_start_clock = None;
            guard.active_footprint_bytes = None;
            (gen, new_label, old_label)
        };
        mount_prepared_content_unit(
            app,
            state_clone,
            url,
            resolved_bounds,
            generation,
            label,
            stale_label,
        )
        .await
    }
}

/// Fault-injection command for Stage 2 crash-recovery verification only.
#[cfg(feature = "content-surface-child")]
#[tauri::command]
pub(crate) async fn content_unit_inject_termination(
    app: AppHandle,
    state: State<'_, ContentSurfaceState>,
) -> Result<Value, String> {
    if !is_stage2_lab_mode() {
        return Err("content_unit_inject_termination requires PIWIN_STAGE2_LAB=1".to_string());
    }
    let label = state
        .lock_authority()?
        .active_webview_label
        .clone()
        .ok_or_else(|| "no active content webview".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let wv = app
            .get_webview(&label)
            .ok_or_else(|| format!("webview `{label}` not found"))?;
        #[cfg(target_os = "macos")]
        let detail = macos_webview::inject_webcontent_termination(&wv);
        #[cfg(not(target_os = "macos"))]
        let detail = json!({ "killed": false, "method": "unsupported-platform" });
        eprintln!("[piwin content_surface] inject_termination label={label} detail={detail}");
        Ok(json!({
            "label": label,
            "pid": detail.get("pid").cloned().unwrap_or(Value::Null),
            "killed": detail.get("killed").and_then(Value::as_bool).unwrap_or(false),
            "detail": detail,
            "injectedAtMs": now_ms(),
        }))
    })
    .await
    .map_err(|err| format!("inject_termination join error: {err}"))?
}
