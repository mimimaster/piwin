//! Artifact hosting shared by the piwin Tauri shells (Desktop and iOS).
//!
//!
//! @file lib.rs —— crate 总装入口（本文件是三个源文件里最薄的胶水层）
//!
//! 职责：把另外两个模块组合成 Tauri 插件并导出给桌面/iOS 壳使用：
//!   - protocol.rs：隔离的 `piwin-artifact:` 自定义协议（文档仓库 + 静态 kit 服务）
//!   - bridge.rs：macOS/iOS WKWebView 的原生回传通道（尺寸/点击/下载上报）
//!
//! 两个壳（Desktop、iOS）加载同一个前端，都跑在 `tauri://` 下；Tauri 会往
//! 页面 CSP 追加脚本哈希，导致沙箱 iframe 无法继承主页面 CSP，因此每个壳
//! 都需要同样的两件原生部件：隔离文档协议 + WKWebView 回传通道。
//!
//! Both shells load the same front end under `tauri://`, where Tauri appends
//! script hashes to the page CSP. An Artifact iframe therefore needs the same
//! two native pieces on every shell: an isolated document scheme (`protocol`)
//! and the WKWebView return channel for size/action messages (`bridge`).

pub mod bridge;
pub mod protocol;

pub use bridge::install_artifact_bridge;
pub use protocol::artifact_document_put;

use tauri::Manager;

/// 主框架守卫：一旦主窗口试图导航到 `piwin-artifact:` /
/// `*.piwin-artifact.localhost`，立即把它弹回应用主页。
///
/// 为什么需要：iframe 的沙箱防线靠的是 iframe 元素自身的 sandbox 属性，
/// 但如果“主窗口本身”被诱导航到恶意 artifact 文档，防线就失效了。
/// 这里就是针对主窗口的兜底：只允许 iframe 用这个协议，主框架不许。
///
/// 实现细节：不能在 `on_navigation` 里拒绝——wry 的 `on_navigation` 对
/// iframe 加载也会触发，会误杀正常的 artifact iframe；
/// `on_page_load` 只在主框架加载时触发，正好。`tauri dev` 模式下
/// 主页地址是 dev server（dev_url），打包版则按 artifact URL 的形状
/// 反推回对应的 tauri 协议地址。
/// Bounce the main frame off `piwin-artifact:` / `*.piwin-artifact.localhost`.
/// wry `on_navigation` also sees iframe loads, so it cannot deny this scheme.
/// `on_page_load` is main-frame only on WKWebView.
fn artifact_scheme_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("artifact-scheme-guard")
        .on_page_load(|webview, payload| {
            // 只盯主窗口：其它 webview（如浮层）加载 artifact 是合法的。
            if webview.label() != protocol::ARTIFACT_WEBVIEW_LABEL {
                return;
            }
            // 只在导航“开始”时拦截（不是加载完成），弹回动作越早越少闪烁。
            if payload.event() != tauri::webview::PageLoadEvent::Started {
                return;
            }
            // 不是 artifact 地址就放行（正常前端导航）。
            if !protocol::is_artifact_document_url(payload.url()) {
                return;
            }
            // 算出该回哪个主页：dev 模式回 dev server，打包版按形状反推。
            let dev_url = if tauri::is_dev() {
                webview.config().build.dev_url.clone()
            } else {
                None
            };
            let home = protocol::app_home_url(payload.url(), dev_url.as_ref());
            let _ = webview.navigate(home);
        })
        .build()
}

/// Registers the document scheme, its store and the main-frame guard.
///
/// The shell still lists `artifact_document_put` in its invoke handler and
/// calls `install_artifact_bridge` from `setup`, once the main webview exists.
pub fn register_artifact_documents<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> tauri::Builder<R> {
    builder
        .plugin(artifact_scheme_guard())
        .register_asynchronous_uri_scheme_protocol(
            protocol::ARTIFACT_SCHEME,
            |context, request, responder| {
                let application = context.app_handle().clone();
                let webview_label = context.webview_label().to_owned();
                // The document put can race the iframe request; waiting must
                // never block the WebKit main thread.
                tauri::async_runtime::spawn_blocking(move || {
                    let store = application.state::<protocol::ArtifactDocumentStore>();
                    responder.respond(protocol::handle_artifact_request(
                        &store,
                        &webview_label,
                        &request,
                        protocol::ARTIFACT_DOCUMENT_WAIT,
                    ));
                });
            },
        )
        .manage(protocol::ArtifactDocumentStore::default())
}
