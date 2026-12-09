# @piwin/mobile

> **Piwin 移动端壳应用** — 基于 Tauri 2 构建、连接远程 Piwin Host 的轻量移动端客户端。

[English](./README.md) | **简体中文**

---

## 设计定位与边界

本包**刻意不包含**任何 Node / Pi Sidecar、本地终端、MCP 运行器、Skill 执行器或直接文件系统访问能力。它作为远程 Host 的纯客户端壳，通过 `HostClient` 连接宿主完成：

- 读取安全的项目与会话模型
- 流式对话与实时输出渲染
- 权限审批决议交互
- 上传小体积图片作为 Host 不透明资产（后续迭代将持续完善配对与安全凭据存储体验）

---

## 双前端架构（ADR 0084）

本壳应用默认打包了两套前端界面，可按需无缝切换：

| 前端模式 | 挂载路径 | 来源与状态 | 切换方式 |
| :--- | :--- | :--- | :--- |
| **默认工作台（Default）** | `/` | 复用 `apps/desktop` 的响应式工作台（shell-only 构建） | `Settings → General → 界面模式` |
| **经典墨石（Classic）** | `/classic/` | 本包内置的 Inkstone 移动端界面（已冻结，仅修崩溃问题） | `案头 → 界面模式` |

- `pnpm --dir apps/mobile build:shell` 会将两套前端合并构建至 `dist/`，并作为 Tauri 的 `beforeBuildCommand` 执行。
- `pnpm dev` / `ios:dev` 当前仍单独服务 Classic 界面。
- 设备端原生能力由两套界面共享，统一沉淀在 `@piwin/host-client` 中（包括配对码解析、Keychain 凭据保险库、客户端工具运行时与 `device-tools/` 下的 HealthKit 桥接）；本包仅负责将其绑定到 Tauri `invoke` 通道。

---

## Classic 墨石壳模块结构

Classic 界面的视觉设计源自 `docs/design/inkstone/mobile/`。它严格遵守**瘦客户端（Thin Host Client）**原则——每个界面只读取 Host 命令与推送，所有操作均转化为 Host 指令下发，不在手机端本地执行或自行推断状态：

| 模块路径 | 职责说明 |
| :--- | :--- |
| `src/inkstone/transcript/` | 对话回合投影（每次 Host Run 对应一个回合头，含思考/工具/人工介入的墨线工作折叠）、按需加载工具输出（`session/tool-output`）、权限印章与问卷交互卡（`extension/ui_request` → `extension/ui_resolve`） |
| `src/inkstone/host/` | 单会话实时状态（上下文占用率、排队轮次与介入请求、计划 / Todo、变更摘要） |
| `src/inkstone/settings/` | 基于 `settings/get` / `settings/apply` 及对应列表命令驱动的设置分区 |
| `src/hooks/mobile-offline-cache.ts` | 设备本地仅有的两类缓存：按 Host 端点隔离的最近会话列表只读快照（Host 离线时占位展示）与单会话输入草稿；**凭据绝不写入 `localStorage`** |

执行计划与进度详见：`docs/plans/2026-09-25-mobile-shell-host-parity.md`。

---

## 开发与构建

在 Monorepo 根目录执行：

```bash
# 启动 Web 端开发服务器
pnpm --dir apps/mobile dev

# 类型检查与构建
pnpm --dir apps/mobile typecheck
pnpm --dir apps/mobile build
```

---

## 原生工程配置（iOS / Android）

- **最低系统版本**：原生 iOS 壳目标版本为 **iOS 15+**（与 Swift 插件保持一致）；Tauri 与 Xcode 模板须保持相同的最低部署版本。
- **并发运行时校验**：每次 iOS 构建后，务必在仓库根目录执行 `pnpm verify:mobile-ios-runtime`，用于拦截与 `ActivityKit` 冲突的旧版内嵌并发运行时。
- **生成原生工程**：在 Xcode / Android Studio 就绪后初始化 Tauri 平台项目：

```bash
pnpm --dir apps/mobile ios:init
pnpm --dir apps/mobile android:init
```

> **提示：** 自动生成的 `src-tauri/gen/` 目录属于本地构建产物并已被 Git 忽略；切勿向移动端应用添加桌面端 Sidecar 资源或外部可执行二进制。

---

## iOS 应用图标资产

- `src-tauri/icons/icon.png` 是 1024px 全出血不透明移动端母版图，采用共享的 Inkstone（砚）视觉稿且去除了桌面端 Dock 内边距（由 iOS 系统自行裁切圆角）。
- `pnpm ios:assets` 会重新生成全套 18 种 iPhone/iPad 图标尺寸并同步更新 Xcode Asset Catalog。原生初始化、本地开发与外壳构建流程均会自动触发该同步，防止旧 Catalog 残留带内边距的小图标。更换图标后须重新安装原生构建至真机方可生效。

---

## 启动屏与双层 Splash

冷启动采用**双层同色无缝衔接**机制，确保纸/墨底色之间零白屏闪烁：

1. **原生 `LaunchScreen.storyboard`**：纯纸色背景（`#f6f5f4`），深色模式下切换为墨色（`#181716`）。受追踪源码位于 `src-tauri/ios/launch/`，执行 `pnpm ios:assets` 会同步复制到生成的 Xcode 工程中。（iOS 会缓存启动屏，修改后需卸载重装 App 生效。）
2. **Web 启动闪屏（`launch-splash/`）**：先在纸面盖上「砚」印章，再依次写出字标。该闪屏同时内联至两套前端入口页（Classic 通过 Vite 插件注入，Web 工作台通过 `build-shell-dist` 注入），在 `#root` 完成首次渲染且至少展示 `1.6s` 后淡出；同一会话内刷新或开启系统 *Reduce Motion（减弱动态效果）* 时会跳过动画，并设有 `12s` 超时兜底强制移除。

---

## 实时语音（Live）与灵动岛（Dynamic Island）

### 实时活动卡片（Live Activity）

- 在 **iOS 17+** 设备上，本地发起的 Live 语音通话可通过 Live Activity 展示通话状态、已持续时长、静音、挂断与返回会话控件；锁屏卡片中刻意省略会话标题以保护隐私。
- 生成的 Xcode 工程内嵌 `PiwinLiveActivityExtension` 小组件目标；更新原生项目模板后需运行 `ios:init` 重新生成。
- **1.0 App Store 构建说明**：由于 `app.piwin.mobile.live-activity` 尚未配置 App Store 描述文件，当前 `src-tauri/Info.plist` 暂未声明 `NSSupportsLiveActivities`，插件会上报 Live Activities 不可用，但 **Live 实时语音通话本身仍可无卡片正常运行**。待配好描述文件后，按代码注释在两处补回扩展嵌入与 Info.plist 键值即可重新启用。

### 音频通道与权限预算

| 语音路径 | 后台运行与音频行为 |
| :--- | :--- |
| **Grok / OpenAI Realtime PCM** | 走原生 iOS 音频通道与受鉴权的原生 Socket；仅在用户主动开启通话并持有音频会话期间激活音频后台模式 |
| **Codex WebRTC / Gemini** | 保持在前台媒体路径运行 |

- **调度与验收边界**：Host 任务准入与权限审批可能会挂起等待壳应用回到前台；锁屏录音与蓝牙耳机切换需以真机验收为准（所有权、隐私与验证边界详见 ADR 0085）。
- **超时与权限恢复**：启动 Live 时会先进入独立的麦克风等待态——未响应的麦克风授权请求在 **30 秒**后过期；Host 状态查询与结束控制拥有 **5 秒**超时预算，Host 启动拥有 **30 秒**预算。若用户此前拒绝过麦克风权限，系统会记住决定且不再弹窗，需前往 **iOS 系统设置**手动重新开启。原生插件默认能力集已包含音频事件监听器的注册与注销，用于接收实时连接状态。
