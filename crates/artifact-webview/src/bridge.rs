//!
//! @file bridge.rs —— WKWebView 原生回传通道（仅 macOS / iOS 编译）
//!
//! 背景：Artifact iframe 需要向主界面报告“内容多高/用户点了什么/下载请求”等
//! 消息。正常 Web 应该用 window.webkit.messageHandlers.postMessage，但
//! WKWebView 在 release 版会丢弃沙箱子框→父框的 DOM 消息，所以必须在
//! 原生层注册一个帧作用域的 WKScriptMessageHandler（名称 piwinArtifact）
//! 作为唯一的回传通道，把消息转成 Tauri 事件发给主窗口。
//!
//! 信任模型：沙箱 artifact 帧可能被 WKWebView 误报成主框或 about:blank，
//! 所以帧身份不是可靠的信任信号。真正的防线是本文件对消息的白名单解析
//!（类型、动作、大小、字段全部严格校验）+ 前端侧的 channelId 匹配。

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod webkit {
    use objc2::{
        define_class, msg_send,
        rc::Retained,
        runtime::{NSObject, ProtocolObject},
        DeclaredClass, MainThreadOnly,
    };
    use objc2_foundation::{ns_string, MainThreadMarker, NSObjectProtocol, NSString};
    use objc2_web_kit::{WKScriptMessage, WKScriptMessageHandler, WKUserContentController};
    use serde_json::Value;
    use tauri::{AppHandle, Emitter, Manager};

    /// 转发给主窗口的 Tauri 事件名（前端监听这个事件消费桥消息）。
    const ARTIFACT_BRIDGE_EVENT: &str = "piwin-artifact-bridge";
    /// 普通桥消息的大小上限：32 KiB（尺寸/探针/轻量动作足够了）。
    const MAX_ARTIFACT_BRIDGE_BYTES: usize = 32 * 1024;
    // Generated files use bounded base64 bytes; other bridge messages keep 32 KiB.
    // Matches MAX_ARTIFACT_DOWNLOAD_BYTES in @piwin/contracts.
    // 下载消息例外：dataUrl 是 base64（膨胀 4/3 倍），上限按 8MiB 原文反推，
    // 再留 32KiB 给消息其余部分；与 contracts 里的下载字节上限对齐。
    const MAX_ARTIFACT_DOWNLOAD_MESSAGE_BYTES: usize =
        ((8 * 1024 * 1024 + 2) / 3) * 4 + MAX_ARTIFACT_BRIDGE_BYTES;

    /// ObjC 侧需要携带的实例变量：转发事件用的 AppHandle。
    pub struct ArtifactBridgeHandlerIvars {
        app_handle: AppHandle,
    }

    // objc2 宏：声明一个继承 NSObject、只能在主线程使用、携带上面 ivars 的类。
    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = ArtifactBridgeHandlerIvars]
        struct ArtifactBridgeHandler;

        unsafe impl NSObjectProtocol for ArtifactBridgeHandler {}

        unsafe impl WKScriptMessageHandler for ArtifactBridgeHandler {
            // WKWebView 回调入口：iframe 调 window.webkit.messageHandlers
            // .piwinArtifact.postMessage(...) 最终走到这里（帧作用域，
            // 不受 release 版丢消息的影响）。
            #[unsafe(method(userContentController:didReceiveScriptMessage:))]
            fn did_receive(
                this: &ArtifactBridgeHandler,
                _controller: &WKUserContentController,
                message: &WKScriptMessage,
            ) {
                // Sandboxed artifact frames (piwin-artifact scheme or data: in browsers)
                // may be mis-reported as the main frame or about:blank, so frame
                // identity is not a stable trust signal.
                // The bounded protocol parser plus UI channelId match remain.
                unsafe {
                    // 消息体必须是字符串（前端发的是 JSON 文本）；其它类型直接丢。
                    let body = message.body();
                    let Ok(body) = body.downcast::<NSString>() else {
                        return;
                    };
                    // 白名单解析：不认识的、超限的、字段不对的全丢弃（返回 None）。
                    let Some(payload) = parse_artifact_bridge_message(&body.to_string()) else {
                        return;
                    };
                    // 转成 Tauri 事件，发给 label 为 "main" 的主窗口。
                    let _ = this
                        .ivars()
                        .app_handle
                        .emit_to("main", ARTIFACT_BRIDGE_EVENT, payload);
                }
            }
        }
    );

    impl ArtifactBridgeHandler {
        /// 把 handler 注册进 WKUserContentController（名字必须是前端调用的
        /// "piwinArtifact"）。WKUserContentController 会持有 handler 的引用。
        fn install(controller: &WKUserContentController, app_handle: AppHandle) {
            let marker = MainThreadMarker::new().expect("WKWebView setup must run on main thread");
            let allocated = marker
                .alloc::<ArtifactBridgeHandler>()
                .set_ivars(ArtifactBridgeHandlerIvars { app_handle });
            let handler: Retained<Self> = unsafe { msg_send![super(allocated), init] };
            let protocol_handler = ProtocolObject::from_ref(&*handler);
            unsafe {
                controller
                    .addScriptMessageHandler_name(protocol_handler, ns_string!("piwinArtifact"));
            }
            // WKUserContentController retains the registered handler.
        }
    }

    /// 对外入口：找到主窗口，穿透到平台 WebView（WKWebView），注册 handler。
    pub fn install_artifact_bridge(app_handle: &AppHandle) -> tauri::Result<()> {
        let Some(webview) = app_handle.get_webview_window("main") else {
            return Ok(());
        };
        let app_handle = app_handle.clone();
        webview.with_webview(move |platform_webview| unsafe {
            let controller: &WKUserContentController = &*platform_webview.controller().cast();
            ArtifactBridgeHandler::install(controller, app_handle);
        })?;
        Ok(())
    }

    ///
    /// 桥消息白名单解析器（安全核心）。
    ///
    /// 规则：
    /// 1. 总大小先卡 MAX_ARTIFACT_DOWNLOAD_MESSAGE_BYTES（下载专用上限）；
    /// 2. 必须是合法 JSON，且 type / channelId 必须存在；
    /// 3. 非“下载”消息超过 32KiB 直接拒；
    /// 4. channelId 非空且 ≤ 200 字符（前端用它匹配消息属于哪个 artifact 实例）；
    /// 5. 按类型逐一校验必需字段，缺一个都拒（未知类型也拒）。
    ///
    /// 返回 Some(原始 JSON) 表示放行转发；None 表示静默丢弃。
    fn parse_artifact_bridge_message(body: &str) -> Option<Value> {
        if body.len() > MAX_ARTIFACT_DOWNLOAD_MESSAGE_BYTES {
            return None;
        }
        let payload: Value = serde_json::from_str(body).ok()?;
        // 唯一例外：artifact/download 可以突破 32KiB（文件内容走 base64）。
        let is_download = payload.get("type")?.as_str()? == "piwin-artifact:action"
            && payload.get("action").and_then(Value::as_str) == Some("artifact/download");
        if body.len() > MAX_ARTIFACT_BRIDGE_BYTES && !is_download {
            return None;
        }
        // channelId：消息属于哪个 artifact 实例的路由键，非空且 ≤ 200 字符。
        let channel_id = payload.get("channelId")?.as_str()?;
        if channel_id.is_empty() || channel_id.len() > 200 {
            return None;
        }
        // 分类型校验必需字段（这里只验形状，不执行任何语义逻辑）。
        match payload.get("type")?.as_str()? {
            // 尺寸上报：iframe 高度 / 视口高度 / 修订号，供主界面自动撑高容器。
            "piwin-artifact:size" => {
                payload.get("height")?.as_f64()?;
                payload.get("viewportHeight")?.as_f64()?;
                payload.get("revision")?.as_u64()?;
            }
            // 动作：只允许三个轻量动作 + 受限的下载动作，其余全拒。
            "piwin-artifact:action" => match payload.get("action")?.as_str()? {
                // propose-text：把文本填入输入框；unsupported/open-link：降级提示/外链。
                "composer/propose-text" | "artifact/download-unsupported" | "artifact/open-link" => {}
                // 下载：dataUrl 必须以 data: 开头（file:///etc/passwd 这类会被拒）；
                // 文件名可选但 ≤ 256 字符。MIME/base64/解码大小的精细校验在壳层解析器。
                "artifact/download" => {
                    let download = payload.get("payload")?;
                    let data_url = download.get("dataUrl")?.as_str()?;
                    if !data_url.starts_with("data:") {
                        return None;
                    }
                    if let Some(filename) = download.get("filename") {
                        if filename.as_str()?.chars().count() > 256 {
                            return None;
                        }
                    }
                    // The shell's shared parser validates MIME, base64 and decoded size.
                }
                _ => return None,
            },
            // 对比度探针：只接受布尔字段（供设置页显示徽标）。
            // Expressive contrast probe: booleans and counts only (badge).
            "piwin-artifact:contrast" => {
                let low = payload.get("lowContrast")?.as_bool()?;
                let mismatch = payload.get("themeMismatch")?.as_bool()?;
                if !low && !mismatch {
                    return None;
                }
            }
            // 布局探针：只接受正的碎裂文本计数（0 视为无问题，拒收）。
            // Layout probe: a positive count only (badge).
            "piwin-artifact:layout" => {
                if payload.get("shatteredText")?.as_u64()? == 0 {
                    return None;
                }
            }
            _ => return None,
        }
        Some(payload)
    }

    #[cfg(test)]
    mod tests {
        use super::parse_artifact_bridge_message;

        #[test]
        fn accepts_generated_downloads_above_the_normal_bridge_cap_only() {
            let mut payload = serde_json::json!({
                "type": "piwin-artifact:action", "channelId": "artifact-1",
                "action": "artifact/download",
                "payload": { "filename": "cat.png", "dataUrl": format!("data:image/png;base64,{}", "AAAA".repeat(10_000)) }
            });
            assert!(parse_artifact_bridge_message(&payload.to_string()).is_some());
            payload["action"] = "composer/propose-text".into();
            assert!(parse_artifact_bridge_message(&payload.to_string()).is_none());
            payload["action"] = "artifact/download".into();
            payload["payload"]["dataUrl"] = "file:///etc/passwd".into();
            assert!(parse_artifact_bridge_message(&payload.to_string()).is_none());
            assert!(parse_artifact_bridge_message(&"x".repeat(super::MAX_ARTIFACT_DOWNLOAD_MESSAGE_BYTES + 1)).is_none());
        }

        #[test]
        fn accepts_only_bounded_known_messages() {
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:size","channelId":"artifact-1","height":684,"viewportHeight":80,"revision":0}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:size","channelId":"artifact-1","height":684,"viewportHeight":80,"revision":0,"seq":0}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:size","channelId":"artifact-1","height":684}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"unknown","channelId":"artifact-1","height":684}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:action","channelId":"artifact-1","action":"shell/run"}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:action","channelId":"artifact-1","action":"artifact/download-unsupported","payload":{"filename":"demo.html"}}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:action","channelId":"artifact-1","action":"artifact/open-link","payload":{"url":"https://example.com/cat.png"}}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:action","channelId":"artifact-1","action":"flashcard/rate","payload":{"cardId":"card-abc12345-xyz","rating":"good"}}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:action","channelId":"artifact-1","action":"flashcard/open-source","payload":{"cardId":"card-abc12345-xyz"}}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:contrast","channelId":"artifact-1","lowContrast":true,"themeMismatch":false,"sampled":10,"failing":2,"minRatio":2.1}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:contrast","channelId":"artifact-1","lowContrast":false,"themeMismatch":false}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:contrast","channelId":"artifact-1","lowContrast":"yes","themeMismatch":false}"#
            )
            .is_none());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:layout","channelId":"artifact-1","shatteredText":3}"#
            )
            .is_some());
            assert!(parse_artifact_bridge_message(
                r#"{"type":"piwin-artifact:layout","channelId":"artifact-1","shatteredText":0}"#
            )
            .is_none());
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub use webkit::install_artifact_bridge;

// 非 Apple 平台：无需原生桥（Windows/Linux 的 Tauri WebView 没有这个丢消息问题），
// 提供一个空实现保持调用方签名一致。
#[cfg(not(any(target_os = "macos", target_os = "ios")))]
pub fn install_artifact_bridge(_app_handle: &tauri::AppHandle) -> tauri::Result<()> {
    Ok(())
}
