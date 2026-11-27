//! Isolated Stage 2 packaged verification harness for `content-surface-child`.
//!
//! Only activates when both `--features content-surface-child` AND env
//! `PIWIN_STAGE2_LAB=1` are set with an explicit non-default `PIWIN_ROOT`.
//! Normal production runs never enter this path.

use std::path::PathBuf;

use serde_json::{json, Value};
use tauri::webview::WebviewBuilder;
use tauri::window::WindowBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, State, WebviewUrl};

use crate::host_bridge::{host_process_pid, HostBridgeState};
use crate::memory_pressure::process_rusage;

use super::macos_webview::{now_ms, query_webview_pid};
use super::ContentSurfaceState;

pub(crate) fn is_stage2_lab_mode() -> bool {
    std::env::var("PIWIN_STAGE2_LAB")
        .map(|v| v.trim() == "1")
        .unwrap_or(false)
}

pub(crate) fn validated_stage2_isolated_root() -> Result<PathBuf, String> {
    let raw = std::env::var("PIWIN_ROOT")
        .map_err(|_| "PIWIN_STAGE2_LAB=1 requires explicit PIWIN_ROOT env var".to_string())?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("PIWIN_STAGE2_LAB=1 requires non-empty PIWIN_ROOT".to_string());
    }
    let chosen = PathBuf::from(trimmed);
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let default_root = home.join(".piwin");
        if chosen == default_root {
            return Err("stage2-lab refuses to use ~/.piwin".to_string());
        }
        if let (Ok(c1), Ok(c2)) = (chosen.canonicalize(), default_root.canonicalize()) {
            if c1 == c2 {
                return Err("stage2-lab refuses to use canonical ~/.piwin".to_string());
            }
        }
    }
    Ok(chosen)
}

pub(crate) fn setup_stage2_lab_window(app: &tauri::App) -> tauri::Result<()> {
    let _ = validated_stage2_isolated_root()
        .map_err(|msg| std::io::Error::new(std::io::ErrorKind::PermissionDenied, msg))?;

    let window = WindowBuilder::new(app, "main")
        .title("piwin-stage2-lab")
        .inner_size(1280.0, 840.0)
        .resizable(true)
        .build()?;

    let shell = window.add_child(
        WebviewBuilder::new("shell", WebviewUrl::App("stage2-shell.html".into())),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(1280.0, 200.0),
    )?;
    crate::memory_pressure::tune_webview_memory_policy(&shell);
    Ok(())
}

#[tauri::command]
pub(crate) fn stage2_get_config() -> Result<Value, String> {
    if !is_stage2_lab_mode() {
        return Err("stage2_get_config requires PIWIN_STAGE2_LAB=1".to_string());
    }
    let root = validated_stage2_isolated_root()?;
    let raw = std::env::var("PIWIN_STAGE2_CONFIG_JSON").unwrap_or_else(|_| "{}".to_string());
    let mut val: Value = serde_json::from_str(&raw)
        .map_err(|err| format!("invalid PIWIN_STAGE2_CONFIG_JSON: {err}"))?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "piwinRoot".to_string(),
            Value::String(root.to_string_lossy().into_owned()),
        );
    }
    Ok(val)
}

#[tauri::command]
pub(crate) async fn stage2_process_inventory(
    app: AppHandle,
    host_state: State<'_, HostBridgeState>,
    surface_state: State<'_, ContentSurfaceState>,
) -> Result<Value, String> {
    if !is_stage2_lab_mode() {
        return Err("stage2_process_inventory requires PIWIN_STAGE2_LAB=1".to_string());
    }
    let host_pid = host_process_pid(&host_state);
    let snap = surface_state.lock_authority()?.snapshot();
    tauri::async_runtime::spawn_blocking(move || {
        let mut labels: Vec<String> = app.webviews().keys().cloned().collect();
        labels.sort();
        let mut webviews = Vec::new();
        for label in labels {
            let Some(wv) = app.get_webview(&label) else {
                continue;
            };
            let pid = query_webview_pid(&wv);
            let ru = pid.and_then(process_rusage);
            webviews.push(json!({
                "label": label,
                "pid": pid,
                "startClock": ru.map(|r| r.start_clock.to_string()),
                "footprintBytes": ru.map(|r| r.footprint_bytes),
                "residentBytes": ru.map(|r| r.resident_bytes),
            }));
        }
        let desk_pid = std::process::id() as i32;
        let desk_ru = process_rusage(desk_pid);
        let host_info = host_pid.map(|p| {
            let ru = process_rusage(p as i32);
            json!({
                "pid": p,
                "startClock": ru.map(|r| r.start_clock.to_string()),
                "footprintBytes": ru.map(|r| r.footprint_bytes),
                "residentBytes": ru.map(|r| r.resident_bytes),
            })
        });
        let result = json!({
            "timestampMs": now_ms(),
            "desktop": {
                "pid": desk_pid,
                "startClock": desk_ru.map(|r| r.start_clock.to_string()),
                "footprintBytes": desk_ru.map(|r| r.footprint_bytes),
                "residentBytes": desk_ru.map(|r| r.resident_bytes),
            },
            "host": host_info,
            "webviews": webviews,
            "contentUnit": snap,
        });
        if let Ok(root) = validated_stage2_isolated_root() {
            let dir = root.join("diagnostics").join("memory");
            if std::fs::create_dir_all(&dir).is_ok() {
                if let Ok(body) = serde_json::to_vec(&result) {
                    let tmp = dir.join("stage2-pids.json.tmp");
                    let target = dir.join("stage2-pids.json");
                    if std::fs::write(&tmp, body).is_ok() {
                        let _ = std::fs::rename(&tmp, &target);
                    }
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|err| format!("stage2_process_inventory join error: {err}"))?
}

#[tauri::command]
pub(crate) fn stage2_write_report(path: String, report: Value) -> Result<(), String> {
    if !is_stage2_lab_mode() {
        return Err("stage2_write_report requires PIWIN_STAGE2_LAB=1".to_string());
    }
    let target = crate::validate_lab_report_path(&path, validated_stage2_isolated_root)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|err| format!("mkdir failed: {err}"))?;
    }
    let body = serde_json::to_vec_pretty(&report).map_err(|err| err.to_string())?;
    let tmp = target.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|err| format!("write tmp failed: {err}"))?;
    std::fs::rename(&tmp, &target).map_err(|err| format!("rename failed: {err}"))?;
    Ok(())
}

/// Trigger the real production window-close graceful shutdown path (`CloseRequested`
/// → `app_shutdown::begin_graceful_shutdown` → child WebView close + Host stop → exit).
#[tauri::command]
pub(crate) fn stage2_trigger_graceful_close(app: AppHandle) -> Result<(), String> {
    if !is_stage2_lab_mode() {
        return Err("stage2_trigger_graceful_close requires PIWIN_STAGE2_LAB=1".to_string());
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    crate::app_shutdown::begin_graceful_shutdown(
        app.clone(),
        crate::app_shutdown::ShutdownTrigger::CloseWindow(window),
    );
    Ok(())
}
