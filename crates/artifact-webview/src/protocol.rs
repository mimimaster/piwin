//!
//! @file protocol.rs —— 隔离的 `piwin-artifact:` 文档协议（本 crate 的核心）
//!
//! 目标：让沙箱 iframe 里的 Artifact 文档**不继承**打包应用的 CSP。
//! Tauri 会往页面 `script-src` 追加脚本哈希，这会让 WebKit 的 `data:` iframe
//! 里禁掉 `'unsafe-inline'`，所以文档必须以独立协议地址发布。
//!
//! 加载链路：
//!   1. 前端通过 IPC（`artifact_document_put`）把 HTML 文档放进内存仓库；
//!   2. iframe 以 `piwin-artifact://localhost/<id>` 挂载；
//!   3. WebView 向本协议 handler 请求该 id，本文件原样返回文档字节。
//!
//! 为什么文档不走 URL：wry 会把自定义协议请求解析成 `http::Uri`，
//! 超过 65_534 字节直接拒掉且不会进 handler；而 artifact 文档
//! （主题 CSS + bridge 引导 + 源码）base64 后动辄超过这个长度。
//!
//! 竞态设计：iframe 与发布动作发生在同一次提交里，请求可能先于 put 到达。
//! handler 会**等最多 3 秒**（ARTIFACT_DOCUMENT_WAIT）直到对应的 put 出现。
//!
//! 为什么不靠响应头的 `sandbox allow-scripts` 拦 IPC：Tauri 2.11 起
//! 自定义协议属 `Origin::Local`，IPC 按帧 URL 的 scheme 判定，与文档 origin
//! 无关——头拦不住 IPC，还可能掐断 WKWebView 的 bridge 引导。真正的防线是：
//! iframe 自带 `sandbox="allow-scripts"`；iframe 没有主框架 invoke key，
//! 无法调用 Tauri 命令；主窗口另有 lib.rs 里的弹回守卫。
//!
//! Tests: put/get 边界、竞态等待、非法 id/method/query 全拒绝且不回显内容。
//! Isolated `piwin-artifact:` documents so sandbox iframes do not inherit the
//! packaged app CSP. Tauri appends script hashes to `script-src`, which
//! disables `'unsafe-inline'` for WebKit `data:` frames.
//!
//! Documents are published over IPC (`artifact_document_put`) into a bounded
//! in-memory store and loaded as `piwin-artifact://localhost/<id>`. They cannot
//! travel in the URL: wry parses scheme requests into `http::Uri`, which rejects
//! anything over 65 534 bytes and answers 404 without calling this handler, and
//! a base64 srcdoc (theme CSS + bridge + source) routinely exceeds that.
//!
//! The iframe mounts in the same commit that publishes, so a request may arrive
//! before its document. The handler waits briefly for the matching put.
//!
//! Custom protocols are `Origin::Local` in Tauri 2.11: IPC is keyed off the
//! frame URL scheme, not the document origin. A response-header
//! `sandbox allow-scripts` does **not** deny that IPC, and it can block the
//! height-bridge bootstrap in WKWebView. Iframes cannot invoke commands without
//! the main-frame invoke key. wry's macOS `on_navigation` also fires for iframe
//! loads, so the main-window defense is `on_page_load` bouncing the main frame
//! home. iframe `sandbox="allow-scripts"` stays on the element.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri::http::{header, HeaderName, HeaderValue, Method, Request, Response, StatusCode};
use tauri::Url;

pub const ARTIFACT_SCHEME: &str = "piwin-artifact";
/// 取文档时等待“竞态 put”的最长时间（iframe 与发布同帧发生，请求可能先到）。
pub const ARTIFACT_DOCUMENT_WAIT: Duration = Duration::from_secs(3);

// ---- 容量上限（与 @piwin/contracts 的 MAX_ARTIFACT_DOCUMENT_BYTES 保持一致）
// Keep aligned with MAX_ARTIFACT_DOCUMENT_BYTES in @piwin/contracts.
/// 单个文档上限：2 MB（模型生成的 HTML，防止吃内存）。
const MAX_DOCUMENT_BYTES: usize = 2 * 1024 * 1024;
/// 仓库总字节上限：32 MB。
const MAX_STORE_BYTES: usize = 32 * 1024 * 1024;
/// 仓库文档份数上限：256 份（任一上限超出即按 LRU 驱逐）。
const MAX_STORE_DOCUMENTS: usize = 256;
/// 合法文档 id 的长度范围：16–64 字符（防止碰撞/探测任意路径）。
const MIN_DOCUMENT_ID_LEN: usize = 16;
const MAX_DOCUMENT_ID_LEN: usize = 64;
/// 本协议只对 label 为 "main" 的 webview 开放（其它一律 403）。
pub const ARTIFACT_WEBVIEW_LABEL: &str = "main";
/// Windows 上自定义 scheme 语义不同，用 localhost 主机名变体承载同一协议。
const WINDOWS_ARTIFACT_HOST: &str = "piwin-artifact.localhost";
const HTML_CONTENT_TYPE: &str = "text/html; charset=utf-8";
const TEXT_CONTENT_TYPE: &str = "text/plain; charset=utf-8";
const INVALID_DOCUMENT_BODY: &[u8] = b"invalid artifact document";
const MISSING_DOCUMENT_BODY: &[u8] = b"artifact document not found";
const METHOD_NOT_ALLOWED_BODY: &[u8] = b"method not allowed";
const FORBIDDEN_BODY: &[u8] = b"forbidden";
const JS_CONTENT_TYPE: &str = "text/javascript; charset=utf-8";
const IMMUTABLE_CACHE: &str = "public, max-age=31536000, immutable";
/// Artifact kit v1（图表 + 图标设计）编译进二进制的静态 JS。
/// 用 `pnpm exec tsx scripts/emit-kit.ts`（packages/artifact 里）重新生成。
/// 路径里带版本号，因为响应按 immutable 缓存一年——升级 kit 必须换路径；
/// 与 packages/artifact/src/kit/index.ts 的 ARTIFACT_KIT_V1_PATH 保持同步。
const ARTIFACT_KIT_V1_PATH: &str = "/lib/v1/kit-1.2.0.js";
const ARTIFACT_KIT_V1_JS: &[u8] = include_bytes!("../../../packages/artifact/kit/v1/kit.js");
/// Artifact viz kit (ADR 0093), loaded only by documents with a viz figure.
/// Same regeneration script; keep in step with `ARTIFACT_VIZ_PATH`.
const ARTIFACT_VIZ_V1_PATH: &str = "/lib/v1/viz-1.0.0.js";
const ARTIFACT_VIZ_V1_JS: &[u8] = include_bytes!("../../../packages/artifact/kit/v1/viz.js");
/// Artifact interactive kit (ADR 0105), loaded only by documents with a lab,
/// quiz, or xray figure. Keep in step with `ARTIFACT_INTERACT_PATH`.
const ARTIFACT_INTERACT_V1_PATH: &str = "/lib/v1/interact-1.0.0.js";
const ARTIFACT_INTERACT_V1_JS: &[u8] =
    include_bytes!("../../../packages/artifact/kit/v1/interact.js");

/// 发布失败原因：id 非法，或文档超 2 MB。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArtifactDocumentError {
    InvalidId,
    TooLarge,
}

impl std::fmt::Display for ArtifactDocumentError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidId => formatter.write_str("invalid artifact document id"),
            Self::TooLarge => formatter.write_str("artifact document too large"),
        }
    }
}

/// 文档 id 校验：16–64 字节，且只允许 ASCII 字母/数字/`-`/`_`。
/// 这是路径安全锚点——非法 id 根本进不了仓库，也就不可能被拿来探测路径。
fn is_valid_document_id(id: &str) -> bool {
    (MIN_DOCUMENT_ID_LEN..=MAX_DOCUMENT_ID_LEN).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// 仓库内部结构（受 Mutex 保护）。
#[derive(Default)]
struct StoreInner {
    /// id → 文档字节（Arc 共享，取出的克隆只拷贝指针）。
    documents: HashMap<String, Arc<[u8]>>,
    /// LRU 顺序队列：越靠前越旧（驱逐时从队首弹出）。
    order: VecDeque<String>,
    /// 当前总字节数（驱动字节上限驱逐）。
    bytes: usize,
}

impl StoreInner {
    /// 把 id 移到 LRU 队尾（标记为最近使用）。
    fn touch(&mut self, id: &str) {
        if let Some(position) = self.order.iter().position(|entry| entry == id) {
            if let Some(entry) = self.order.remove(position) {
                self.order.push_back(entry);
            }
        }
    }

    fn remove(&mut self, id: &str) {
        if let Some(previous) = self.documents.remove(id) {
            self.bytes -= previous.len();
            self.order.retain(|entry| entry != id);
        }
    }

    /// 驱逐循环：份数或字节任一超限，就从最旧的开始删，直到都达标。
    fn evict_to_fit(&mut self) {
        while self.documents.len() > MAX_STORE_DOCUMENTS || self.bytes > MAX_STORE_BYTES {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(document) = self.documents.remove(&oldest) {
                self.bytes -= document.len();
            }
        }
    }
}

/// 有界的 LRU 文档仓库：键是前端随机生成的 id，防止冲突/枚举。
/// put 与 get 可并发；Condvar 用于 get 等待竞态 put。
#[derive(Default)]
pub struct ArtifactDocumentStore {
    inner: Mutex<StoreInner>,
    published: Condvar,
}

impl ArtifactDocumentStore {
    /// 发布（或替换）一个文档。id 非法或超 2MB 返回错误；成功后唤醒所有等待者。
    pub fn put(&self, id: &str, html: String) -> Result<(), ArtifactDocumentError> {
        if !is_valid_document_id(id) {
            return Err(ArtifactDocumentError::InvalidId);
        }
        if html.len() > MAX_DOCUMENT_BYTES {
            return Err(ArtifactDocumentError::TooLarge);
        }
        let document: Arc<[u8]> = Arc::from(html.into_bytes());
        let mut inner = self.inner.lock().unwrap_or_else(|error| error.into_inner());
        inner.remove(id);
        inner.bytes += document.len();
        inner.documents.insert(id.to_owned(), document);
        inner.order.push_back(id.to_owned());
        inner.evict_to_fit();
        drop(inner);
        self.published.notify_all();
        Ok(())
    }

    /// 取文档；不存在则最多等 `wait` 时长（给竞态 put 时间），到期仍无则 None。
    /// 等待期间锁会阶段性释放（wait_timeout），不阻塞其它线程的 put。
    /// Returns the document, waiting up to `wait` for a racing put.
    pub fn get_or_wait(&self, id: &str, wait: Duration) -> Option<Arc<[u8]>> {
        let deadline = Instant::now() + wait;
        let mut inner = self.inner.lock().unwrap_or_else(|error| error.into_inner());
        loop {
            if let Some(document) = inner.documents.get(id).cloned() {
                inner.touch(id);
                return Some(document);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return None;
            }
            inner = self
                .published
                .wait_timeout(inner, remaining)
                .unwrap_or_else(|error| error.into_inner())
                .0;
        }
    }
}

/// Tauri 命令：前端把 artifact HTML 通过 IPC 发布进仓库。
/// @param id  前端随机生成的 16–64 字符文档 id
/// @param html 完整文档字符串（≤2MB）
#[tauri::command]
pub fn artifact_document_put(
    store: tauri::State<'_, ArtifactDocumentStore>,
    id: String,
    html: String,
) -> Result<(), String> {
    store.put(&id, html).map_err(|error| error.to_string())
}

/// 判断 URL 是否是 artifact 文档（自定义 scheme 或 Windows 主机名变体）。
/// 注意 host 匹配是全等而非后缀匹配：evil.piwin-artifact.localhost 不算。
/// True when `url` is an artifact document (custom scheme or Windows host).
pub fn is_artifact_document_url(url: &Url) -> bool {
    if url.scheme() == ARTIFACT_SCHEME {
        return true;
    }
    matches!(url.scheme(), "http" | "https") && url.host_str() == Some(WINDOWS_ARTIFACT_HOST)
}

/// 主框架误导航到 artifact 地址后应回的主页。
/// dev_url 只在 `tauri dev` 下存在；打包版按 artifact URL 的 scheme 形状
/// 反推对应的 tauri 协议主页（tauri://localhost 等）。
/// App home to restore after a main-frame artifact navigation.
///
/// `dev_url` is Some only for `tauri dev` (`tauri::is_dev()`). Packaged
/// builds map the artifact URL shape back to the matching tauri protocol.
pub fn app_home_url(artifact_url: &Url, dev_url: Option<&Url>) -> Url {
    if let Some(dev_url) = dev_url {
        return dev_url.clone();
    }
    let home = match artifact_url.scheme() {
        "https" => "https://tauri.localhost/",
        "http" => "http://tauri.localhost/",
        _ => "tauri://localhost/",
    };
    Url::parse(home).expect("static app home URL")
}

/// 组装协议响应的公共助手：统一加 Content-Type 与安全头。
fn protocol_response(
    status: StatusCode,
    content_type: &'static str,
    body: impl Into<Vec<u8>>,
) -> Response<Vec<u8>> {
    protocol_response_with_cache(status, content_type, "no-store", body)
}

fn protocol_response_with_cache(
    status: StatusCode,
    content_type: &'static str,
    cache_control: &'static str,
    body: impl Into<Vec<u8>>,
) -> Response<Vec<u8>> {
    let mut response = Response::new(body.into());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    // 统一安全头：nosniff 防 MIME 嗅探；no-referrer 防地址泄露到外链。
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_control));
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    response
}

/// 本协议请求的总入口（由 Tauri 注册为自定义协议 handler）。
/// 防线顺序：只服务 "main" webview → 只收 GET → 禁 query → 静态 kit 白名单
/// → /lib/ 其余一律 404 → 校验 id → 取文档（可等 3 秒竞态 put）。
/// 阻塞注意：可能等待竞态 put，必须在非主线程跑。
/// Blocking: may wait up to `wait` for the document. Run off the main thread.
pub fn handle_artifact_request(
    store: &ArtifactDocumentStore,
    webview_label: &str,
    request: &Request<Vec<u8>>,
    wait: Duration,
) -> Response<Vec<u8>> {
    // 其它 webview（浮层等）不允许访问：任何身份都要先过 label 这一关。
    if webview_label != ARTIFACT_WEBVIEW_LABEL {
        return protocol_response(StatusCode::FORBIDDEN, TEXT_CONTENT_TYPE, FORBIDDEN_BODY);
    }
    if request.method() != Method::GET {
        return protocol_response(
            StatusCode::METHOD_NOT_ALLOWED,
            TEXT_CONTENT_TYPE,
            METHOD_NOT_ALLOWED_BODY,
        );
    }
    // 带 query 的请求直接拒：我们铸造的加载 URL 不含 query/fragment，
    // 出现即异常（也防止用 query 探测缓存/参数行为）。
    // Query/fragment are not part of the load URL we mint.
    if request.uri().query().is_some() {
        return protocol_response(
            StatusCode::BAD_REQUEST,
            TEXT_CONTENT_TYPE,
            INVALID_DOCUMENT_BODY,
        );
    }
    // Static, read-only kit files. A fixed allowlist: no filesystem, no
    // parameters, nothing else under /lib/ resolves.
    let kit_file = match request.uri().path() {
        ARTIFACT_KIT_V1_PATH => Some(ARTIFACT_KIT_V1_JS),
        ARTIFACT_VIZ_V1_PATH => Some(ARTIFACT_VIZ_V1_JS),
        ARTIFACT_INTERACT_V1_PATH => Some(ARTIFACT_INTERACT_V1_JS),
        _ => None,
    };
    if let Some(body) = kit_file {
        return protocol_response_with_cache(StatusCode::OK, JS_CONTENT_TYPE, IMMUTABLE_CACHE, body);
    }
    if request.uri().path().starts_with("/lib/") {
        return protocol_response(StatusCode::NOT_FOUND, TEXT_CONTENT_TYPE, MISSING_DOCUMENT_BODY);
    }
    // 错误响应是固定文本，绝不回显请求里的 id（防反射型内容注入）。
    let id = request.uri().path().strip_prefix('/').unwrap_or_default();
    if !is_valid_document_id(id) {
        return protocol_response(
            StatusCode::BAD_REQUEST,
            TEXT_CONTENT_TYPE,
            INVALID_DOCUMENT_BODY,
        );
    }
    match store.get_or_wait(id, wait) {
        Some(document) => protocol_response(StatusCode::OK, HTML_CONTENT_TYPE, document.to_vec()),
        None => protocol_response(
            StatusCode::NOT_FOUND,
            TEXT_CONTENT_TYPE,
            MISSING_DOCUMENT_BODY,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f8b6c1e-9d7a-4c55-8a41-2d3e4f5a6b7c";
    const NO_WAIT: Duration = Duration::from_millis(0);

    fn id(index: usize) -> String {
        format!("doc-{index:016}")
    }

    fn request(method: &str, uri: &str) -> Request<Vec<u8>> {
        Request::builder()
            .method(method)
            .uri(uri)
            .body(Vec::new())
            .expect("artifact protocol test request")
    }

    fn get(store: &ArtifactDocumentStore, uri: &str) -> Response<Vec<u8>> {
        handle_artifact_request(store, "main", &request("GET", uri), NO_WAIT)
    }

    #[test]
    fn put_rejects_invalid_ids_and_oversized_documents() {
        let store = ArtifactDocumentStore::default();
        assert_eq!(
            store.put("short", "<p>x</p>".into()),
            Err(ArtifactDocumentError::InvalidId)
        );
        assert_eq!(
            store.put("../../etc/passwd-0000", "<p>x</p>".into()),
            Err(ArtifactDocumentError::InvalidId)
        );
        assert_eq!(
            store.put(&"a".repeat(MAX_DOCUMENT_ID_LEN + 1), "<p>x</p>".into()),
            Err(ArtifactDocumentError::InvalidId)
        );
        assert_eq!(
            store.put(ID, "x".repeat(MAX_DOCUMENT_BYTES + 1)),
            Err(ArtifactDocumentError::TooLarge)
        );
    }

    #[test]
    fn serves_published_unicode_html_larger_than_the_uri_limit() {
        let store = ArtifactDocumentStore::default();
        let document = format!("<title>鹈鹕</title>{}", "<p>自然撑开</p>".repeat(8_000));
        assert!(document.len() > 65_534);
        store.put(ID, document.clone()).expect("put");
        let response = get(&store, &format!("piwin-artifact://localhost/{ID}"));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).map(|value| value.as_bytes()),
            Some(HTML_CONTENT_TYPE.as_bytes())
        );
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).map(|value| value.as_bytes()),
            Some("no-store".as_bytes())
        );
        assert!(response.headers().get(header::CONTENT_SECURITY_POLICY).is_none());
        assert_eq!(response.body().as_slice(), document.as_bytes());

        let windows = get(&store, &format!("http://piwin-artifact.localhost/{ID}"));
        assert_eq!(windows.status(), StatusCode::OK);
    }

    #[test]
    fn republishing_an_id_replaces_the_document() {
        let store = ArtifactDocumentStore::default();
        store.put(ID, "<p>old</p>".into()).expect("put");
        store.put(ID, "<p>new</p>".into()).expect("put");
        let response = get(&store, &format!("piwin-artifact://localhost/{ID}"));
        assert_eq!(response.body().as_slice(), b"<p>new</p>");
        let inner = store.inner.lock().expect("lock");
        assert_eq!(inner.documents.len(), 1);
        assert_eq!(inner.order.len(), 1);
        assert_eq!(inner.bytes, "<p>new</p>".len());
    }

    #[test]
    fn evicts_least_recently_used_documents_by_count() {
        let store = ArtifactDocumentStore::default();
        for index in 0..MAX_STORE_DOCUMENTS {
            store.put(&id(index), "<p>x</p>".into()).expect("put");
        }
        // Reading the oldest makes it recent, so the next put evicts id(1).
        assert!(store.get_or_wait(&id(0), NO_WAIT).is_some());
        store.put(&id(MAX_STORE_DOCUMENTS), "<p>x</p>".into()).expect("put");
        assert!(store.get_or_wait(&id(0), NO_WAIT).is_some());
        assert!(store.get_or_wait(&id(1), NO_WAIT).is_none());
        assert_eq!(store.inner.lock().expect("lock").documents.len(), MAX_STORE_DOCUMENTS);
    }

    #[test]
    fn evicts_least_recently_used_documents_by_bytes() {
        let store = ArtifactDocumentStore::default();
        let large = "x".repeat(MAX_DOCUMENT_BYTES);
        let fits = MAX_STORE_BYTES / MAX_DOCUMENT_BYTES;
        for index in 0..=fits {
            store.put(&id(index), large.clone()).expect("put");
        }
        let inner = store.inner.lock().expect("lock");
        assert!(inner.bytes <= MAX_STORE_BYTES);
        assert!(!inner.documents.contains_key(&id(0)));
        assert!(inner.documents.contains_key(&id(fits)));
    }

    #[test]
    fn a_request_waits_for_a_racing_put() {
        let store = Arc::new(ArtifactDocumentStore::default());
        let publisher = Arc::clone(&store);
        let handle = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            publisher.put(ID, "<p>late</p>".into()).expect("put");
        });
        let response = handle_artifact_request(
            &store,
            "main",
            &request("GET", &format!("piwin-artifact://localhost/{ID}")),
            Duration::from_secs(2),
        );
        handle.join().expect("publisher");
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.body().as_slice(), b"<p>late</p>");
    }

    #[test]
    fn missing_documents_404_after_the_wait() {
        let store = ArtifactDocumentStore::default();
        let started = Instant::now();
        let response = handle_artifact_request(
            &store,
            "main",
            &request("GET", &format!("piwin-artifact://localhost/{ID}")),
            Duration::from_millis(30),
        );
        assert!(started.elapsed() >= Duration::from_millis(30));
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn rejects_other_webviews_methods_queries_and_bad_ids_without_echo() {
        let store = ArtifactDocumentStore::default();
        store.put(ID, "<p>ok</p>".into()).expect("put");
        let uri = format!("piwin-artifact://localhost/{ID}");

        let overlay = handle_artifact_request(&store, "pet-overlay", &request("GET", &uri), NO_WAIT);
        assert_eq!(overlay.status(), StatusCode::FORBIDDEN);

        let post = handle_artifact_request(&store, "main", &request("POST", &uri), NO_WAIT);
        assert_eq!(post.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(post.body().as_slice(), METHOD_NOT_ALLOWED_BODY);

        assert_eq!(get(&store, &format!("{uri}?cache=1")).status(), StatusCode::BAD_REQUEST);

        let invalid = get(&store, "piwin-artifact://localhost/not-valid!!!");
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
        let body = String::from_utf8_lossy(invalid.body());
        assert_eq!(body.as_ref(), "invalid artifact document");
        assert!(!body.contains("not-valid"));
    }

    #[test]
    fn serves_only_the_compiled_kit_under_lib() {
        let store = ArtifactDocumentStore::default();
        for uri in [
            "piwin-artifact://localhost/lib/v1/kit-1.2.0.js",
            "http://piwin-artifact.localhost/lib/v1/kit-1.2.0.js",
        ] {
            let response = get(&store, uri);
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers().get(header::CONTENT_TYPE).map(|value| value.as_bytes()),
                Some(JS_CONTENT_TYPE.as_bytes())
            );
            assert_eq!(
                response.headers().get(header::CACHE_CONTROL).map(|value| value.as_bytes()),
                Some(IMMUTABLE_CACHE.as_bytes())
            );
            assert!(response.body().starts_with(b"/* piwin artifact kit 1."));
        }
        let viz = get(&store, "piwin-artifact://localhost/lib/v1/viz-1.0.0.js");
        assert_eq!(viz.status(), StatusCode::OK);
        assert!(viz.body().starts_with(b"/* piwin artifact viz 1."));
        let interact = get(&store, "piwin-artifact://localhost/lib/v1/interact-1.0.0.js");
        assert_eq!(interact.status(), StatusCode::OK);
        assert!(interact.body().starts_with(b"/* piwin artifact interact 1."));
        for uri in [
            "piwin-artifact://localhost/lib/v1/icons.json",
            "piwin-artifact://localhost/lib/v1/../../etc/passwd",
            "piwin-artifact://localhost/lib/v2/kit.js",
            "piwin-artifact://localhost/lib/v1/kit.js",
        ] {
            assert_eq!(get(&store, uri).status(), StatusCode::NOT_FOUND, "{uri}");
        }
        assert_eq!(
            get(&store, "piwin-artifact://localhost/lib/v1/kit-1.2.0.js?x=1").status(),
            StatusCode::BAD_REQUEST
        );
        let other = handle_artifact_request(
            &store,
            "pet-overlay",
            &request("GET", "piwin-artifact://localhost/lib/v1/kit-1.2.0.js"),
            NO_WAIT,
        );
        assert_eq!(other.status(), StatusCode::FORBIDDEN);
        let post = handle_artifact_request(
            &store,
            "main",
            &request("POST", "piwin-artifact://localhost/lib/v1/kit-1.2.0.js"),
            NO_WAIT,
        );
        assert_eq!(post.status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[test]
    fn artifact_document_urls_are_detected_on_both_platform_shapes() {
        assert!(is_artifact_document_url(
            &Url::parse("piwin-artifact://localhost/abc").expect("url")
        ));
        assert!(is_artifact_document_url(
            &Url::parse("http://piwin-artifact.localhost/abc").expect("url")
        ));
        assert!(is_artifact_document_url(
            &Url::parse("https://piwin-artifact.localhost/abc").expect("url")
        ));
        assert!(!is_artifact_document_url(
            &Url::parse("tauri://localhost/index.html").expect("url")
        ));
        assert!(!is_artifact_document_url(
            &Url::parse("http://localhost/abc").expect("url")
        ));
        assert!(!is_artifact_document_url(
            &Url::parse("http://evil.piwin-artifact.localhost/abc").expect("url")
        ));
    }

    #[test]
    fn app_home_url_prefers_dev_url_then_matches_artifact_shape() {
        let dev = Url::parse("http://127.0.0.1:1420/").expect("dev");
        let artifact = Url::parse("piwin-artifact://localhost/abc").expect("artifact");
        assert_eq!(app_home_url(&artifact, Some(&dev)).as_str(), dev.as_str());
        assert_eq!(app_home_url(&artifact, None).as_str(), "tauri://localhost/");
        assert_eq!(
            app_home_url(
                &Url::parse("http://piwin-artifact.localhost/abc").expect("http"),
                None
            )
            .as_str(),
            "http://tauri.localhost/"
        );
        assert_eq!(
            app_home_url(
                &Url::parse("https://piwin-artifact.localhost/abc").expect("https"),
                None
            )
            .as_str(),
            "https://tauri.localhost/"
        );
    }
}
