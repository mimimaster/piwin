//! macOS WKWebView platform helpers for `content_surface`.
//!
//! Every private WebKit selector (`_webProcessIdentifier`, `_close`,
//! `_clearWebProcessCache`, `_killWebContentProcess`) is strictly guarded by
//! `respondsToSelector:`.
//!
//! Why `-[WKWebView _close]` is required before `tauri::Webview::close()`:
//! Phase 1 packaged experiments proved that `wry 0.57.1`'s `InnerWebView::drop`
//! explicitly calls `self.webview.retain()`, keeping the ObjC `WKWebView` alive
//! for the lifetime of the app and preventing WebKit from retiring its
//! `WebContent` process (~1.8–2.1 GiB retained indefinitely). Calling
//! `-[WKWebView _close]` detaches the `WebPageProxy` cleanly so the old
//! `WebContent` process exits within ~0.1–0.6s.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::memory_pressure::process_rusage;

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "macos")]
pub(crate) fn query_webview_pid(webview: &tauri::Webview) -> Option<i32> {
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
pub(crate) fn query_webview_pid(_webview: &tauri::Webview) -> Option<i32> {
    None
}

pub(crate) fn is_process_alive_matching(pid: i32, expected_start_clock: Option<&str>) -> bool {
    let Some(rusage) = process_rusage(pid) else {
        return false;
    };
    match expected_start_clock {
        Some(expected) => rusage.start_clock.to_string() == expected,
        None => true,
    }
}

/// Poll OS `proc_pid_rusage` until `(pid, start_clock)` exits or `timeout` elapses.
pub(crate) fn wait_for_process_retirement(
    pid: i32,
    expected_start_clock: Option<&str>,
    timeout: Duration,
) -> (bool, Option<u64>) {
    let deadline = Instant::now() + timeout;
    loop {
        if !is_process_alive_matching(pid, expected_start_clock) {
            return (true, Some(now_ms()));
        }
        if Instant::now() >= deadline {
            return (false, None);
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// Invoke `-[WKWebView _close]` on macOS before `tauri::Webview::close()`.
#[cfg(target_os = "macos")]
pub(crate) fn invoke_wkwebview_close(webview: &tauri::Webview) -> bool {
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let _ = webview.with_webview(move |platform_webview| unsafe {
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
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn invoke_wkwebview_close(_webview: &tauri::Webview) -> bool {
    false
}

/// Reap WebProcessCache entries via a surviving peer WebView's `WKProcessPool`.
#[cfg(target_os = "macos")]
pub(crate) fn clear_peer_process_cache(peer_webview: &tauri::Webview) -> bool {
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let _ = peer_webview.with_webview(move |platform_webview| unsafe {
        use objc2::runtime::AnyObject;
        let raw = platform_webview.inner().cast::<AnyObject>();
        let cleared = raw
            .as_ref()
            .map(|any_wv| crate::memory_pressure::clear_webview_process_cache_raw(any_wv))
            .unwrap_or(false);
        let _ = tx.send(cleared);
    });
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn clear_peer_process_cache(_peer_webview: &tauri::Webview) -> bool {
    false
}

/// Make the target `WKWebView` the macOS `NSWindow`'s first responder so
/// keyboard events, IME composition, and VoiceOver/accessibility target it.
#[cfg(target_os = "macos")]
#[allow(dead_code)]
pub(crate) fn focus_webview_native(webview: &tauri::Webview) -> bool {
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let _ = webview.with_webview(move |platform_webview| unsafe {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        let raw = platform_webview.inner().cast::<AnyObject>();
        let ok = raw
            .as_ref()
            .map(|any_wv| {
                let ns_window: *mut AnyObject = msg_send![any_wv, window];
                if let Some(win) = ns_window.as_ref() {
                    let accepted: bool = msg_send![win, makeFirstResponder: any_wv];
                    accepted
                } else {
                    false
                }
            })
            .unwrap_or(false);
        let _ = tx.send(ok);
    });
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
#[allow(dead_code)]
pub(crate) fn focus_webview_native(webview: &tauri::Webview) -> bool {
    webview.set_focus().is_ok()
}

/// Query which WebView currently owns the `NSWindow` first responder (for
/// focus/IME/accessibility verification).
#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
pub(crate) fn query_window_focus_info(app: &tauri::AppHandle) -> Value {
    use tauri::Manager;
    let mut labels: Vec<String> = app.webviews().keys().cloned().collect();
    labels.sort();
    let mut entries = Vec::new();
    for label in labels {
        let Some(wv) = app.get_webview(&label) else {
            continue;
        };
        let (tx, rx) = std::sync::mpsc::channel::<Value>();
        let label_clone = label.clone();
        let _ = wv.with_webview(move |platform_webview| unsafe {
            use objc2::runtime::AnyObject;
            use objc2::{msg_send, sel};
            let raw = platform_webview.inner().cast::<AnyObject>();
            let info = if let Some(any_wv) = raw.as_ref() {
                let ns_window: *mut AnyObject = msg_send![any_wv, window];
                let mut is_first_responder = false;
                let mut responder_class = String::new();
                if let Some(win) = ns_window.as_ref() {
                    let responder: *mut AnyObject = msg_send![win, firstResponder];
                    if let Some(resp) = responder.as_ref() {
                        let cls = resp.class();
                        responder_class = cls.name().to_string_lossy().into_owned();
                        let is_self = std::ptr::eq(
                            resp as *const AnyObject,
                            any_wv as *const AnyObject,
                        );
                        let is_descendant: bool = if is_self {
                            true
                        } else {
                            let responds_desc: bool =
                                msg_send![resp, respondsToSelector: sel!(isDescendantOf:)];
                            if responds_desc {
                                msg_send![resp, isDescendantOf: any_wv]
                            } else {
                                false
                            }
                        };
                        is_first_responder = is_descendant;
                    }
                }
                let accepts_first_responder: bool = msg_send![any_wv, acceptsFirstResponder];
                let accessibility_enabled: bool = {
                    let responds: bool =
                        msg_send![any_wv, respondsToSelector: sel!(isAccessibilityElement)];
                    if responds {
                        msg_send![any_wv, isAccessibilityElement]
                    } else {
                        true
                    }
                };
                json!({
                    "label": label_clone,
                    "isFirstResponder": is_first_responder,
                    "responderClass": responder_class,
                    "acceptsFirstResponder": accepts_first_responder,
                    "accessibilityElement": accessibility_enabled,
                })
            } else {
                json!({ "label": label_clone, "isFirstResponder": false })
            };
            let _ = tx.send(info);
        });
        if let Ok(val) = rx.recv_timeout(Duration::from_secs(2)) {
            entries.push(val);
        }
    }
    json!({
        "timestampMs": now_ms(),
        "webviews": entries,
    })
}

#[cfg(not(all(feature = "content-surface-child", target_os = "macos")))]
pub(crate) fn query_window_focus_info(_app: &tauri::AppHandle) -> Value {
    json!({ "timestampMs": now_ms(), "webviews": [] })
}

/// Fault-injection helper (Stage 2 verification only): terminate the target
/// WebView's backing WebContent process to simulate an OS crash/jetsam death
/// and test automatic checkpoint recovery end to end.
///
/// Tries WebKit's native crash-simulation selectors (`_killWebContentProcess` /
/// `_killWebContentProcessAndResetState`) first and verifies whether the target
/// `(pid, start_clock)` actually exits; falls back to verified `SIGKILL` if the
/// process stays alive.
#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
pub(crate) fn inject_webcontent_termination(webview: &tauri::Webview) -> Value {
    let pid = query_webview_pid(webview);
    let start_clock = pid
        .and_then(process_rusage)
        .map(|r| r.start_clock.to_string());

    let invoke_selector = |name: &'static str| -> bool {
        let (tx, rx) = std::sync::mpsc::channel::<bool>();
        let _ = webview.with_webview(move |platform_webview| unsafe {
            use objc2::runtime::AnyObject;
            use objc2::{msg_send, sel};
            let raw = platform_webview.inner().cast::<AnyObject>();
            let invoked = raw
                .as_ref()
                .map(|any_wv| match name {
                    "_killWebContentProcess" => {
                        let ok: bool =
                            msg_send![any_wv, respondsToSelector: sel!(_killWebContentProcess)];
                        if ok {
                            let _: () = msg_send![any_wv, _killWebContentProcess];
                        }
                        ok
                    }
                    "_killWebContentProcessAndResetState" => {
                        let ok: bool = msg_send![
                            any_wv,
                            respondsToSelector: sel!(_killWebContentProcessAndResetState)
                        ];
                        if ok {
                            let _: () = msg_send![any_wv, _killWebContentProcessAndResetState];
                        }
                        ok
                    }
                    _ => false,
                })
                .unwrap_or(false);
            let _ = tx.send(invoked);
        });
        rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
    };

    let mut attempts: Vec<Value> = Vec::new();
    for sel_name in [
        "_killWebContentProcessAndResetState",
        "_killWebContentProcess",
    ] {
        let invoked = invoke_selector(sel_name);
        let exited = if invoked {
            match pid {
                Some(p) => wait_for_process_retirement(
                    p,
                    start_clock.as_deref(),
                    Duration::from_millis(500),
                )
                .0,
                None => false,
            }
        } else {
            false
        };
        let pid_after = query_webview_pid(webview);
        attempts.push(json!({
            "method": sel_name,
            "invoked": invoked,
            "exited": exited,
            "pidAfter": pid_after,
        }));
        if exited || (pid.is_some() && pid_after != pid) {
            return json!({
                "killed": true,
                "method": sel_name,
                "pid": pid,
                "pidAfter": pid_after,
                "attempts": attempts,
            });
        }
    }

    let Some(target_pid) = pid.filter(|p| *p > 0) else {
        return json!({
            "killed": false,
            "method": "none",
            "pid": pid,
            "attempts": attempts,
            "reason": "no-active-pid",
        });
    };

    // Fallback: verify target is genuinely a WebKit.WebContent process before SIGKILL.
    let mut path_buf = [0u8; 4096];
    let len = unsafe {
        libc::proc_pidpath(
            target_pid,
            path_buf.as_mut_ptr() as *mut libc::c_void,
            path_buf.len() as u32,
        )
    };
    if len <= 0 {
        return json!({
            "killed": false,
            "method": "sigkill-fallback",
            "pid": target_pid,
            "attempts": attempts,
            "errno": std::io::Error::last_os_error().raw_os_error(),
            "reason": "proc_pidpath-failed",
        });
    }
    let path = String::from_utf8_lossy(&path_buf[..len as usize]).into_owned();
    if !path.contains("com.apple.WebKit.WebContent") {
        return json!({
            "killed": false,
            "method": "sigkill-fallback",
            "pid": target_pid,
            "attempts": attempts,
            "procPath": path,
            "reason": "unexpected-process-path",
        });
    }
    let rc = unsafe { libc::kill(target_pid, libc::SIGKILL) };
    let err = if rc == 0 {
        None
    } else {
        std::io::Error::last_os_error().raw_os_error()
    };
    let exited = if rc == 0 {
        wait_for_process_retirement(target_pid, start_clock.as_deref(), Duration::from_secs(2)).0
    } else {
        false
    };
    json!({
        "killed": rc == 0 && exited,
        "method": "sigkill-fallback",
        "pid": target_pid,
        "procPath": path,
        "errno": err,
        "exited": exited,
        "pidAfter": query_webview_pid(webview),
        "attempts": attempts,
    })
}

/// Kernel `kqueue` handle for event-driven `EVFILT_PROC | NOTE_EXIT` monitoring
/// on macOS. Immune to App Nap timer coalescing (`nanosleep` throttling) and
/// uses zero polling CPU while idle.
#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
pub(crate) struct KqueueExitWatcher {
    kq: libc::c_int,
    watched_pid: Option<i32>,
}

#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
const KQ_USER_WAKE_IDENT: usize = 1;

#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WatchPidOutcome {
    Watched,
    Exited,
    Retry,
}

#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
impl KqueueExitWatcher {
    pub(crate) fn new() -> Option<Self> {
        let kq = unsafe { libc::kqueue() };
        if kq < 0 {
            return None;
        }
        let reg = libc::kevent {
            ident: KQ_USER_WAKE_IDENT,
            filter: libc::EVFILT_USER,
            flags: libc::EV_ADD | libc::EV_CLEAR,
            fflags: 0,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        let rc = unsafe {
            libc::kevent(
                kq,
                &reg,
                1,
                std::ptr::null_mut(),
                0,
                std::ptr::null(),
            )
        };
        if rc < 0 {
            unsafe {
                libc::close(kq);
            }
            return None;
        }
        Some(Self {
            kq,
            watched_pid: None,
        })
    }

    pub(crate) fn raw_fd(&self) -> libc::c_int {
        self.kq
    }

    /// Wake a `KqueueExitWatcher` blocked in `wait_next()` from another thread.
    pub(crate) fn trigger_wake(kq: libc::c_int) {
        if kq < 0 {
            return;
        }
        let wake = libc::kevent {
            ident: KQ_USER_WAKE_IDENT,
            filter: libc::EVFILT_USER,
            flags: 0,
            fflags: libc::NOTE_TRIGGER,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        unsafe {
            let _ = libc::kevent(
                kq,
                &wake,
                1,
                std::ptr::null_mut(),
                0,
                std::ptr::null(),
            );
        }
    }

    /// Ensure `EVFILT_PROC | NOTE_EXIT` is registered for `pid`.
    pub(crate) fn watch_pid(&mut self, pid: i32) -> WatchPidOutcome {
        if self.watched_pid == Some(pid) {
            return WatchPidOutcome::Watched;
        }
        if let Some(old_pid) = self.watched_pid.take() {
            let del = libc::kevent {
                ident: old_pid as usize,
                filter: libc::EVFILT_PROC,
                flags: libc::EV_DELETE,
                fflags: 0,
                data: 0,
                udata: std::ptr::null_mut(),
            };
            unsafe {
                let _ = libc::kevent(
                    self.kq,
                    &del,
                    1,
                    std::ptr::null_mut(),
                    0,
                    std::ptr::null(),
                );
            }
        }
        let add = libc::kevent {
            ident: pid as usize,
            filter: libc::EVFILT_PROC,
            flags: libc::EV_ADD | libc::EV_ONESHOT,
            fflags: libc::NOTE_EXIT,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        let mut out: libc::kevent = unsafe { std::mem::zeroed() };
        let zero_timeout = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        let mut rc;
        loop {
            rc = unsafe { libc::kevent(self.kq, &add, 1, &mut out, 1, &zero_timeout) };
            if rc < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::EINTR) {
                continue;
            }
            break;
        }
        if rc < 0 {
            let err = std::io::Error::last_os_error().raw_os_error();
            return if err == Some(libc::ESRCH) {
                WatchPidOutcome::Exited
            } else {
                WatchPidOutcome::Retry
            };
        }
        if rc > 0 && (out.flags & libc::EV_ERROR) != 0 {
            return if out.data as i32 == libc::ESRCH {
                WatchPidOutcome::Exited
            } else {
                WatchPidOutcome::Retry
            };
        }
        if rc > 0 && out.filter == libc::EVFILT_PROC && out.ident == pid as usize {
            return WatchPidOutcome::Exited;
        }
        self.watched_pid = Some(pid);
        WatchPidOutcome::Watched
    }

    /// Block until either the watched PID exits, `trigger_wake()` fires, or `timeout` elapses.
    /// Returns `Some(exited_pid)` if a watched `EVFILT_PROC` exit arrived.
    pub(crate) fn wait_next(&mut self) -> Option<i32> {
        self.wait_next_with_timeout(None)
    }

    pub(crate) fn wait_next_with_timeout(&mut self, timeout: Option<std::time::Duration>) -> Option<i32> {
        let mut events: [libc::kevent; 4] = unsafe { std::mem::zeroed() };
        let ts = timeout.map(|dur| libc::timespec {
            tv_sec: dur.as_secs() as libc::time_t,
            tv_nsec: dur.subsec_nanos() as libc::c_long,
        });
        let ts_ptr = ts.as_ref().map_or(std::ptr::null(), |t| t as *const libc::timespec);
        let rc = unsafe {
            libc::kevent(
                self.kq,
                std::ptr::null(),
                0,
                events.as_mut_ptr(),
                events.len() as libc::c_int,
                ts_ptr,
            )
        };
        if rc <= 0 {
            return None;
        }
        let mut exited_pid = None;
        for ev in &events[..rc as usize] {
            if ev.filter == libc::EVFILT_PROC {
                let pid = ev.ident as i32;
                if self.watched_pid == Some(pid) {
                    self.watched_pid = None;
                }
                exited_pid = Some(pid);
            }
        }
        exited_pid
    }
}

#[cfg(all(feature = "content-surface-child", target_os = "macos"))]
impl Drop for KqueueExitWatcher {
    fn drop(&mut self) {
        if self.kq >= 0 {
            unsafe {
                libc::close(self.kq);
            }
        }
    }
}
