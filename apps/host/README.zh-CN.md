# Piwin Host Server

> **Piwin 独立宿主服务入口** — 面向多客户端协同架构的核心后端 Host 进程。

[English](./README.md) | **简体中文**

---

## 快速启动与布局

### 1. 一体化打包启动（无需完整源码环境）

```bash
pnpm package:web
./dist/piwin-host/start-host.sh
# 默认在 http://127.0.0.1:8787 同时提供 Web 页面与 WebSocket 服务
```

- `pnpm package:host`：仅构建 Host 后端产物。
- `pnpm package:web`：先构建浏览器 UI 并复制到 `dist/piwin-host/web/`；若存在该目录，启动脚本会自动注入 `PIWIN_HOST_WEB_ROOT`。

### 2. 本地进程守护（崩溃自动重启）

```bash
chmod +x scripts/supervise-host.sh
./scripts/supervise-host.sh
# 或指定启动命令：./scripts/supervise-host.sh pnpm --dir apps/host dev
```

### 默认监听参数

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| 绑定地址（bind） | `127.0.0.1` | 仅本机回环监听 |
| 监听端口（port） | `8787` | HTTP / WebSocket 统一端口 |
| 通信协议 | Private WebSocket Host Protocol v1 | 进程内部始终使用明文 `ws://` |

---

## TLS 与对外公布地址（`PIWIN_HOST_ADVERTISED_URL`）

Host Node 进程本身始终创建**明文** `WebSocketServer`。`PIWIN_HOST_ADVERTISED_URL` 仅影响配对二维码和状态日志中打印的接入地址，**不会**在进程内开启 TLS。

典型远程 / 公网部署方案（Host 监听本机回环，由前置反代终结 TLS）：

```bash
# 在 127.0.0.1:8787 前方使用 Tailscale Serve / Caddy / nginx 终结 TLS
PIWIN_HOST_BIND=127.0.0.1 PIWIN_HOST_PORT=8787 \
  PIWIN_HOST_TOKEN="$(openssl rand -hex 32)" \
  PIWIN_HOST_ADVERTISED_URL=wss://host.example.com pnpm --dir apps/host dev
```

> **重要安全约定：**
> - 当 `PIWIN_HOST_ADVERTISED_URL` 指向非回环地址时，**必须**配置 `PIWIN_HOST_TOKEN`，否则 Host 拒绝启动。
> - 桌面端在 **Settings → Remote Host** 中填写该 Token；手机端通过扫码配对接入，无需手动输入此 Token。
> - 若未部署前置 TLS 代理，客户端直接向 Node 进程发起 `wss://host:8787` 连接将会失败；请优先使用 Tailscale Serve 或反向代理。

---

## 认证与连接准入规则

### 免凭据直连条件

仅当**同时满足**以下全部条件时，才允许本机客户端免凭据直连：

1. Host 绑定在回环地址（loopback）
2. 未设置 `PIWIN_HOST_TOKEN`
3. 对端源 IP 为本机回环地址
4. 请求中不含任何代理转发头（`Forwarded`、`X-Forwarded-*`、`X-Real-IP`、`CF-Connecting-IP`、`Tailscale-User-Login`）

反向代理的 TCP 连接同样来自 `127.0.0.1`，因此经由反代进入的请求必须携带 Token 或已配对设备凭据。对于不会注入转发头的 TCP 端口转发工具（如 `frp`、`ngrok tcp`、`socat`），上述启动期校验即为其防线——只要 Host 可从本机之外访问，就务必设置 `PIWIN_HOST_TOKEN`。

### 非回环地址监听鉴权

绑定私网 IP 时需设置 `PIWIN_HOST_BIND`，并至少满足以下其一：配置 `PIWIN_HOST_TOKEN`，或保持设备配对开启（默认开启；可通过 `PIWIN_HOST_PAIRING=0` 关闭）。未配置门禁 Token 且未启用配对存储的非回环绑定会被直接拒绝。

> **风险提示：** 在局域网明文 WebSocket 上传输门禁 Token 会对链路上的其他监听者可见。仅在充分信任的私有网络并接受该风险后，方可设置 `PIWIN_HOST_ALLOW_CLEARTEXT=1`；其他场景一律建议在 Host 前置 TLS 终结代理。

---

## 浏览器 Origin 白名单

浏览器请求会自动附带 `Origin` 头。未配置白名单时，Host 仅放行回环地址与 `tauri://localhost`，其他来源页面将被关闭连接并返回状态码 `4009`。

```bash
PIWIN_HOST_ALLOWED_ORIGINS='https://ui.example.com,http://127.0.0.1:1420' \
  pnpm --dir apps/host dev
```

- 取值为精确 Origin（`scheme://host[:port]`），英文逗号分隔，最多支持 32 个。
- 设置 `PIWIN_HOST_ALLOWED_ORIGINS=*` 将放行所有浏览器 Origin，仅限绝对受信任的私有内网使用。
- CLI 与原生客户端不发送 `Origin` 头，不受此白名单限制。

---

## 设备配对（移动端接入）

Host 默认开启设备配对（也可在桌面端设置中随时开关）。可通过 `PIWIN_HOST_ADVERTISED_URL` 指定配对码及启动二维码中展示的可达公网或 Tailscale 地址：

```bash
PIWIN_HOST_ADVERTISED_URL=wss://mac.tailnet.ts.net pnpm --dir apps/host dev
```

启动流程说明：

1. Host 启动时自动签发一次性配对令牌（有效期约 10 分钟），将哈希值持久化至 `~/.piwin/devices/pairing.json`（权限 `0600`），并在控制台输出 v2 JSON 与 `piwin://pair?...` URI。
2. 手机端必须连接**当前这台** Host 实例——注意桌面端 `pnpm dev:tauri` 启动的是另一个独立进程，二者共同竞争同一份 `~/.piwin` 目录租约。
3. 若绑定通配地址（`0.0.0.0` / `::`），Host 将拒绝打印配对二维码；本地监听地址会被改写为 `ws://127.0.0.1:<port>` 以便本机拨号连接。

---

## 环境变量与客户端版本控制

| 变量名 | 用途说明 |
| :--- | :--- |
| `PIWIN_HOST_BUILD_ID` | 可选，在 `host/hello.hostBuildId` 与监听日志中回显构建标识 |
| `PIWIN_HOST_MIN_CLIENT_VERSION` | 可选，拒绝 `clientVersion` 低于此阈值的客户端（关闭连接并返回 `4002`） |

### 当前远程切片能力边界

当前远程协议切片已完整支持：安全的状态 / 项目 / 会话读取、文本会话控制、权限审批决议、小体积图片资源、带序号的事件重放、游标分页批处理、自动重连与 Host 心跳保活。超大文件 / 断点续传媒体上传与公网 Gateway 部署属于后续迭代切片。
