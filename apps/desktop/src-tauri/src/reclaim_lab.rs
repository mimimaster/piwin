//! Phase 1 macOS packaged WebView reclamation experiment harness.
//!
//! Compiled ONLY with `--features reclaim-lab` (never in production builds).
//! Hosts a single native `main` window containing a lightweight `shell` child
//! WebView plus a swappable `content-gen-N` child WebView, talking to an
//! isolated bundled `piwin-host` sidecar under an explicit non-default
//! `PIWIN_ROOT`.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::webview::WebviewBuilder;
use tauri::window::WindowBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewUrl};

use crate::host_bridge::{host_process_pid, host_stop_now, HostBridgeState};
use crate::memory_pressure::{process_rusage, tune_webview_memory_policy};

pub(crate) const SHELL_WEBVIEW_LABEL: &str = "shell";
const WINDOW_WIDTH: f64 = 1280.0;
const WINDOW_HEIGHT: f64 = 840.0;
const SHELL_HEIGHT: f64 = 160.0;
const CONTENT_HEIGHT: f64 = WINDOW_HEIGHT - SHELL_HEIGHT;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RetiredWebviewRecord {
    pub label: String,
    pub pid: Option<i32>,
    pub start_clock: Option<String>,
    pub footprint_bytes_before_close: Option<u64>,
    pub closed_at_ms: u64,
    pub clear_process_cache: bool,
}

#[derive(Default)]
struct LabInner {
    generation: u32,
    active_content_label: Option<String>,
    retired: Vec<RetiredWebviewRecord>,
}

#[derive(Clone, Default)]
pub(crate) struct ReclaimLabState {
    inner: Arc<Mutex<LabInner>>,
}

impl ReclaimLabState {
    fn set_active(&self, generation: u32, label: String) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.generation = generation;
            guard.active_content_label = Some(label);
        }
    }

    fn active_label(&self) -> Option<String> {
        self.inner
            .lock()
            .ok()
            .and_then(|guard| guard.active_content_label.clone())
    }

    fn next_generation(&self) -> u32 {
        self.inner
            .lock()
            .map(|mut guard| {
                guard.generation += 1;
                guard.generation
            })
            .unwrap_or(1)
    }

    fn record_retired(&self, record: RetiredWebviewRecord) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.active_content_label = None;
            guard.retired.push(record);
        }
    }

    fn retired_records(&self) -> Vec<RetiredWebviewRecord> {
        self.inner
            .lock()
            .map(|guard| guard.retired.clone())
            .unwrap_or_default()
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Fail-closed check: reclaim-lab refuses to run unless `PIWIN_ROOT` is set
/// explicitly and does NOT point to `~/.piwin`.
pub(crate) fn validated_isolated_piwin_root() -> Result<PathBuf, String> {
    let raw = std::env::var("PIWIN_ROOT")
        .map_err(|_| "reclaim-lab requires explicit PIWIN_ROOT env var".to_string())?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("reclaim-lab requires non-empty PIWIN_ROOT".to_string());
    }
    let chosen = PathBuf::from(trimmed);
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let default_root = home.join(".piwin");
        if chosen == default_root {
            return Err("reclaim-lab refuses to use ~/.piwin".to_string());
        }
        if let (Ok(c1), Ok(c2)) = (chosen.canonicalize(), default_root.canonicalize()) {
            if c1 == c2 {
                return Err("reclaim-lab refuses to use canonical ~/.piwin".to_string());
            }
        }
    }
    Ok(chosen)
}

pub(crate) fn setup_lab_window(app: &tauri::App) -> tauri::Result<()> {
    let _ = validated_isolated_piwin_root()
        .map_err(|msg| std::io::Error::new(std::io::ErrorKind::PermissionDenied, msg))?;

    let window = WindowBuilder::new(app, "main")
        .title("piwin-reclaim-lab")
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .resizable(true)
        .build()?;

    let shell_builder = WebviewBuilder::new(
        SHELL_WEBVIEW_LABEL,
        WebviewUrl::App("reclaim-lab-shell.html".into()),
    );
    let shell_wv = window.add_child(
        shell_builder,
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(WINDOW_WIDTH, SHELL_HEIGHT),
    )?;
    tune_webview_memory_policy(&shell_wv);

    let first_label = "content-gen-1".to_string();
    let content_builder = WebviewBuilder::new(
        first_label.clone(),
        WebviewUrl::App("reclaim-lab-content.html?gen=1".into()),
    );
    let content_wv = window.add_child(
        content_builder,
        LogicalPosition::new(0.0, SHELL_HEIGHT),
        LogicalSize::new(WINDOW_WIDTH, CONTENT_HEIGHT),
    )?;
    tune_webview_memory_policy(&content_wv);

    let state = app.state::<ReclaimLabState>();
    state.set_active(1, first_label);
    Ok(())
}

#[cfg(target_os = "macos")]
fn query_webview_pid(webview: &tauri::Webview) -> Option<i32> {
    let (tx, rx) = std::sync::mpsc::channel::<Option<i32>>();
    let _ = webview.with_webview(move |platform_webview| {
        let pid = unsafe {
            use objc2::runtime::AnyObject;
            use objc2::{msg_send, sel};
            let raw = platform_webview.inner().cast::<AnyObject>();
            raw.as_ref().and_then(|wv| {
                let responds: bool =
                    msg_send![wv, respondsToSelector: sel!(_webProcessIdentifier)];
                if !responds {
                    return None;
                }
                let p: i32 = msg_send![wv, _webProcessIdentifier];
                (p > 0).then_some(p)
            })
        };
        let _ = tx.send(pid);
    });
    rx.recv_timeout(Duration::from_secs(2)).ok().flatten()
}

#[cfg(not(target_os = "macos"))]
fn query_webview_pid(_webview: &tauri::Webview) -> Option<i32> {
    None
}

fn process_alive_matching(pid: i32, expected_start_clock: Option<&str>) -> bool {
    let Some(rusage) = process_rusage(pid) else {
        return false;
    };
    match expected_start_clock {
        Some(expected) => rusage.start_clock.to_string() == expected,
        None => true,
    }
}

fn sample_process_json(pid: i32) -> Value {
    match process_rusage(pid) {
        Some(rusage) => json!({
            "pid": pid,
            "alive": true,
            "startClock": rusage.start_clock.to_string(),
            "footprintBytes": rusage.footprint_bytes,
            "residentBytes": rusage.resident_bytes,
        }),
        None => json!({
            "pid": pid,
            "alive": false,
        }),
    }
}

#[tauri::command]
pub(crate) fn lab_get_config() -> Result<Value, String> {
    let root = validated_isolated_piwin_root()?;
    let raw = std::env::var("PIWIN_LAB_CONFIG_JSON").unwrap_or_else(|_| "{}".to_string());
    let mut config: Value =
        serde_json::from_str(&raw).map_err(|err| format!("invalid PIWIN_LAB_CONFIG_JSON: {err}"))?;
    if let Some(obj) = config.as_object_mut() {
        obj.insert(
            "piwinRoot".to_string(),
            Value::String(root.to_string_lossy().into_owned()),
        );
    }
    Ok(config)
}

#[tauri::command]
pub(crate) async fn lab_sample_snapshot(
    app: AppHandle,
    host_state: State<'_, HostBridgeState>,
    lab_state: State<'_, ReclaimLabState>,
) -> Result<Value, String> {
    let host_pid = host_process_pid(&host_state);
    let active_content = lab_state.active_label();
    let retired = lab_state.retired_records();

    tauri::async_runtime::spawn_blocking(move || {
        let mut webviews_out: Vec<Value> = Vec::new();
        let mut labels: Vec<String> = app.webviews().keys().cloned().collect();
        labels.sort();
        for label in labels {
            let Some(wv) = app.get_webview(&label) else {
                continue;
            };
            let pid = query_webview_pid(&wv);
            let info = match pid {
                Some(p) => {
                    let r = process_rusage(p);
                    json!({
                        "label": label,
                        "pid": p,
                        "startClock": r.map(|x| x.start_clock.to_string()),
                        "footprintBytes": r.map(|x| x.footprint_bytes),
                        "residentBytes": r.map(|x| x.resident_bytes),
                    })
                }
                None => json!({
                    "label": label,
                    "pid": Value::Null,
                }),
            };
            webviews_out.push(info);
        }

        let retired_out: Vec<Value> = retired
            .iter()
            .map(|rec| {
                let alive = rec
                    .pid
                    .map(|p| process_alive_matching(p, rec.start_clock.as_deref()))
                    .unwrap_or(false);
                let current_footprint = if alive {
                    rec.pid
                        .and_then(process_rusage)
                        .map(|r| r.footprint_bytes)
                } else {
                    None
                };
                json!({
                    "label": rec.label,
                    "pid": rec.pid,
                    "startClock": rec.start_clock,
                    "footprintBytesBeforeClose": rec.footprint_bytes_before_close,
                    "closedAtMs": rec.closed_at_ms,
                    "clearProcessCache": rec.clear_process_cache,
                    "stillAlive": alive,
                    "currentFootprintBytes": current_footprint,
                })
            })
            .collect();

        let snapshot = json!({
            "timestampMs": now_ms(),
            "activeContentLabel": active_content,
            "desktop": sample_process_json(std::process::id() as i32),
            "host": host_pid.map(|p| sample_process_json(p as i32)),
            "webviews": webviews_out,
            "retired": retired_out,
        });
        write_lab_pids_file(&snapshot);
        Ok(snapshot)
    })
    .await
    .map_err(|err| format!("lab_sample_snapshot join error: {err}"))?
}

fn write_lab_pids_file(snapshot: &Value) {
    let Ok(root) = validated_isolated_piwin_root() else {
        return;
    };
    let dir = root.join("diagnostics").join("memory");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let target = dir.join("lab-pids.json");
    let tmp = dir.join("lab-pids.json.tmp");
    if let Ok(body) = serde_json::to_vec(snapshot) {
        if std::fs::write(&tmp, body).is_ok() {
            let _ = std::fs::rename(&tmp, &target);
        }
    }
}

#[tauri::command]
pub(crate) async fn lab_purge_content_webview(
    app: AppHandle,
    lab_state: State<'_, ReclaimLabState>,
) -> Result<Value, String> {
    let label = lab_state
        .active_label()
        .ok_or_else(|| "no active content webview".to_string())?;
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("content webview `{label}` not found"))?;
    let started = Instant::now();

    #[cfg(target_os = "macos")]
    {
        let status = tauri::async_runtime::spawn_blocking(move || {
            let (tx, rx) = std::sync::mpsc::channel::<String>();
            let tx_clone = tx.clone();
            let dispatch_res = wv.with_webview(move |platform_webview| unsafe {
                use objc2::runtime::AnyObject;
                use objc2_foundation::{NSDate, NSSet};
                use objc2_web_kit::{WKWebView, WKWebsiteDataTypeMemoryCache};

                let raw = platform_webview.inner().cast::<AnyObject>();
                if let Some(any_wv) = raw.as_ref() {
                    crate::memory_pressure::purge_webview_transient_state_raw(any_wv);
                }
                let typed = platform_webview.inner().cast::<WKWebView>();
                let Some(wk) = typed.as_ref() else {
                    let _ = tx_clone.send("missing-wkwebview".to_string());
                    return;
                };
                let store = wk.configuration().websiteDataStore();
                let data_types = NSSet::from_slice(&[WKWebsiteDataTypeMemoryCache]);
                let tx_done = tx_clone.clone();
                let completion = block2::RcBlock::new(move || {
                    let _ = tx_done.send("completed".to_string());
                });
                store.removeDataOfTypes_modifiedSince_completionHandler(
                    &data_types,
                    &NSDate::distantPast(),
                    &completion,
                );
            });
            if let Err(err) = dispatch_res {
                return format!("dispatch-error:{err}");
            }
            rx.recv_timeout(Duration::from_secs(10))
                .unwrap_or_else(|_| "timeout".to_string())
        })
        .await
        .map_err(|err| format!("purge join error: {err}"))?;

        return Ok(json!({
            "ok": status == "completed",
            "status": status,
            "label": label,
            "elapsedMs": started.elapsed().as_millis() as u64,
        }));
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = wv;
        Ok(json!({
            "ok": false,
            "status": "unavailable",
            "label": label,
            "elapsedMs": started.elapsed().as_millis() as u64,
        }))
    }
}

#[tauri::command]
pub(crate) async fn lab_reload_content_webview(
    app: AppHandle,
    lab_state: State<'_, ReclaimLabState>,
) -> Result<Value, String> {
    let label = lab_state
        .active_label()
        .ok_or_else(|| "no active content webview".to_string())?;
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("content webview `{label}` not found"))?;
    let started = Instant::now();
    wv.reload()
        .map_err(|err| format!("reload content webview `{label}` failed: {err}"))?;
    Ok(json!({
        "ok": true,
        "label": label,
        "elapsedMs": started.elapsed().as_millis() as u64,
    }))
}

#[tauri::command]
pub(crate) async fn lab_close_content_webview(
    app: AppHandle,
    lab_state: State<'_, ReclaimLabState>,
    clear_process_cache: Option<bool>,
    wk_close_before_drop: Option<bool>,
) -> Result<Value, String> {
    let label = lab_state
        .active_label()
        .ok_or_else(|| "no active content webview".to_string())?;
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("content webview `{label}` not found"))?;
    let do_clear_cache = clear_process_cache.unwrap_or(false);
    let do_wk_close = wk_close_before_drop.unwrap_or(false);
    let lab_state_clone = lab_state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let old_pid = query_webview_pid(&wv);
        let old_rusage = old_pid.and_then(process_rusage);
        let started = Instant::now();

        let mut wk_closed = false;
        #[cfg(target_os = "macos")]
        if do_wk_close {
            let (tx, rx) = std::sync::mpsc::channel::<bool>();
            let _ = wv.with_webview(move |platform_webview| unsafe {
                use objc2::runtime::AnyObject;
                use objc2::{msg_send, sel};
                let raw = platform_webview.inner().cast::<AnyObject>();
                let closed = raw
                    .as_ref()
                    .map(|any_wv| {
                        let responds: bool = msg_send![any_wv, respondsToSelector: sel!(_close)];
                        if responds {
                            let _: () = msg_send![any_wv, _close];
                            true
                        } else {
                            false
                        }
                    })
                    .unwrap_or(false);
                let _ = tx.send(closed);
            });
            wk_closed = rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false);
        }

        wv.close()
            .map_err(|err| format!("close content webview `{label}` failed: {err}"))?;
        let close_elapsed_ms = started.elapsed().as_millis() as u64;

        let mut cache_cleared = false;
        #[cfg(target_os = "macos")]
        if do_clear_cache {
            if let Some(shell_wv) = app.get_webview(SHELL_WEBVIEW_LABEL) {
                let (tx, rx) = std::sync::mpsc::channel::<bool>();
                let _ = shell_wv.with_webview(move |platform_webview| unsafe {
                    use objc2::runtime::AnyObject;
                    let raw = platform_webview.inner().cast::<AnyObject>();
                    let cleared = raw
                        .as_ref()
                        .map(|any_wv| crate::memory_pressure::clear_webview_process_cache_raw(any_wv))
                        .unwrap_or(false);
                    let _ = tx.send(cleared);
                });
                cache_cleared = rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false);
            }
        }

        let record = RetiredWebviewRecord {
            label: label.clone(),
            pid: old_pid,
            start_clock: old_rusage.map(|r| r.start_clock.to_string()),
            footprint_bytes_before_close: old_rusage.map(|r| r.footprint_bytes),
            closed_at_ms: now_ms(),
            clear_process_cache: do_clear_cache,
        };
        lab_state_clone.record_retired(record.clone());

        Ok(json!({
            "closedLabel": record.label,
            "oldPid": record.pid,
            "oldStartClock": record.start_clock,
            "oldFootprintBytes": record.footprint_bytes_before_close,
            "closeElapsedMs": close_elapsed_ms,
            "clearProcessCache": do_clear_cache,
            "processCacheCleared": cache_cleared,
            "wkCloseBeforeDrop": do_wk_close,
            "wkClosed": wk_closed,
        }))
    })
    .await
    .map_err(|err| format!("close join error: {err}"))?
}

#[tauri::command]
pub(crate) async fn lab_create_content_webview(
    app: AppHandle,
    lab_state: State<'_, ReclaimLabState>,
) -> Result<Value, String> {
    let lab_state_clone = lab_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let window = app
            .get_window("main")
            .ok_or_else(|| "main window not found".to_string())?;
        let generation = lab_state_clone.next_generation();
        let label = format!("content-gen-{generation}");
        let started = Instant::now();
        let builder = WebviewBuilder::new(
            label.clone(),
            WebviewUrl::App(format!("reclaim-lab-content.html?gen={generation}").into()),
        );
        let new_wv = window
            .add_child(
                builder,
                LogicalPosition::new(0.0, SHELL_HEIGHT),
                LogicalSize::new(WINDOW_WIDTH, CONTENT_HEIGHT),
            )
            .map_err(|err| format!("add_child `{label}` failed: {err}"))?;
        tune_webview_memory_policy(&new_wv);
        let create_elapsed_ms = started.elapsed().as_millis() as u64;
        lab_state_clone.set_active(generation, label.clone());
        let new_pid = query_webview_pid(&new_wv);
        let new_rusage = new_pid.and_then(process_rusage);

        Ok(json!({
            "label": label,
            "generation": generation,
            "createElapsedMs": create_elapsed_ms,
            "newPid": new_pid,
            "newStartClock": new_rusage.map(|r| r.start_clock.to_string()),
        }))
    })
    .await
    .map_err(|err| format!("create join error: {err}"))?
}

#[tauri::command]
pub(crate) fn lab_emit_to_content(
    app: AppHandle,
    lab_state: State<'_, ReclaimLabState>,
    event: String,
    payload: Value,
) -> Result<(), String> {
    let label = lab_state
        .active_label()
        .ok_or_else(|| "no active content webview".to_string())?;
    app.emit_to(&label, &event, payload)
        .map_err(|err| format!("emit to `{label}` failed: {err}"))
}

#[tauri::command]
pub(crate) fn lab_emit_to_shell(
    app: AppHandle,
    event: String,
    payload: Value,
) -> Result<(), String> {
    app.emit_to(SHELL_WEBVIEW_LABEL, &event, payload)
        .map_err(|err| format!("emit to shell failed: {err}"))
}

#[tauri::command]
pub(crate) fn lab_write_report(path: String, report: Value) -> Result<(), String> {
    let target = crate::validate_lab_report_path(&path, validated_isolated_piwin_root)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|err| format!("mkdir failed: {err}"))?;
    }
    let body = serde_json::to_vec_pretty(&report).map_err(|err| err.to_string())?;
    let tmp = target.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|err| format!("write tmp failed: {err}"))?;
    std::fs::rename(&tmp, &target).map_err(|err| format!("rename failed: {err}"))?;
    Ok(())
}

#[tauri::command]
pub(crate) fn lab_exit_app(app: AppHandle, host_state: State<'_, HostBridgeState>) {
    let _ = host_stop_now(&host_state);
    app.exit(0);
}
