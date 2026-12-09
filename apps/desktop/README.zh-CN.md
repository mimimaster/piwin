# @piwin/desktop

> **Piwin 桌面端主窗口应用** — 基于 Tauri 2 + Vite + React 构建的 Coding Agent 工作台。

[English](./README.md) | **简体中文**

---

## 环境准备

启动本地开发前，请先确认 Rust 工具链与 Node 包管理器可用：

```bash
source "$HOME/.cargo/env" 2>/dev/null || source /Volumes/BigDisk/DevCache/cargo/env
rustc -V && cargo -V
xcode-select -p
pnpm -v
```

---

## 运行方式

> **注意：** 所有命令都**必须**在 Monorepo 根目录执行，切勿在 `$HOME` 或其他目录直接运行 `pnpm dev:tauri`——Tauri 配置中的 `beforeDevCommand` 通过 `cwd: ".."` 绑定到 `apps/desktop`。

```bash
cd ~/Projects/piwin   # 须位于包含 package.json 与 pnpm-workspace.yaml 的仓库根目录
pnpm install

# 仅启动浏览器端 UI（使用内存 Mock HostClient 传输层）
pnpm dev:desktop
# → http://localhost:1420

# 启动原生 Tauri 桌面窗口（连接实时 HostClient → host serve --mock）
pnpm dev:tauri
```

---

## 传输层与边界约定

| 运行模式 | HostClient 传输通道 | Agent 后端 |
| :--- | :--- | :--- |
| **Vite 浏览器** | 进程内 Mock（`in-process mock`） | 模拟事件（`mock events`） |
| **Tauri 原生窗口** | Rust JSONL 桥接 | `host serve --mock`（默认） |

> **架构红线：** 严禁在 `desktop` 包中直接导入任何 `@earendil-works/*` 包。

---

## 本地 UI 端到端测试（Playwright）

浏览器外壳测试基于进程内 `HostClient` Mock 运行，无需启动 Tauri 或真实 Pi 实例：

```bash
# 在 Monorepo 根目录执行
pnpm --dir apps/desktop e2e:install   # 首次运行需安装 Chromium
pnpm e2e:desktop
```

更多测试说明、视觉回归基线与移动端/内嵌 TUI 布局检查，请查阅 [e2e/README.zh-CN.md](./e2e/README.zh-CN.md)（[英文原文](./e2e/README.md)）。
