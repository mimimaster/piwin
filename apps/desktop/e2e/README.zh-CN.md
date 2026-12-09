# 桌面端 UI 端到端测试（Playwright）

> 面向 Agent Window 桌面外壳的本地优先（Local-first）浏览器端 E2E 测试套件。

[English](./README.md) | **简体中文**

---

## 覆盖范围

| 层级 | 实际运行环境 |
| :--- | :--- |
| **UI 界面** | React Vite 应用（`pnpm dev:desktop`） |
| **Host 通信** | 浏览器内存中的 `HostClient` **Mock** 传输层 |
| **暂未覆盖** | Tauri 原生窗口 + `host serve` Sidecar（真实实时 IPC） |

当前核心场景（`D-M2-05b` 本地切片）：

1. 外壳正常加载、Host 就绪且处于 `tx:mock` 状态
2. 设置面板打开与关闭
3. 打开项目 → 授予信任 → 在列表创建新会话
4. Mock 对话完整往返
5. 视觉回归基线比对（详见下文）

---

## 运行命令

在 Monorepo 根目录执行：

```bash
# 首次安装测试所需的浏览器二进制
pnpm --dir apps/desktop e2e:install

# 运行全部桌面端 E2E 测试
pnpm e2e:desktop

# 有头模式 / Playwright UI 交互调试模式
pnpm --dir apps/desktop e2e:headed
pnpm --dir apps/desktop e2e:ui
```

> 默认情况下，若 `1420` 端口尚未运行服务，Playwright 会自动拉起 Vite（非 CI 环境启用 `reuseExistingServer`）。

### 移动端布局回归（Phone Layout）

```bash
pnpm --dir apps/desktop exec playwright test -c playwright.mobile.config.ts phone-layout
```

`phone-layout.spec.ts` 在模拟设备安全区（insets）下同时检验 **Inkstone（砚）** 纸/墨双面主题的手机壳几何尺寸，涵盖：标题栏高度、贴边主舞台、输入框高度与底边位置、无横向溢出、44pt 触控热区、单列设置页等。手机端几何尺寸由主题样式表读取的布局 Token 控制（`src/styles/region-phone*.css`），任意主题漏读 Token 都会触发该用例失败。

### 对话渲染延迟基线（Transcript Render Lag）

`transcript-render-lag.spec.ts` 基于长会话夹具测量冷启动打开、发送与流式输出、热切换、回到历史锚点以及重启后重新打开的耗时。它会在每次绘制（paint）后采样帧状态，并围绕读者真实感知设防：不该遮挡时绝无遮罩、读者视野下内容不抖动、流式增量在数帧内完成渲染。耗时指标会附在测试报告中；若需贴近发布版的数据，请对生产构建执行：

```bash
VITE_PIWIN_E2E_FIXTURES=true pnpm --dir apps/desktop exec vite build --outDir /tmp/piwin-prod
pnpm --dir apps/desktop exec vite preview --outDir /tmp/piwin-prod --port 1439 --strictPort --host 127.0.0.1
PIWIN_E2E_PORT=1439 pnpm --dir apps/desktop exec playwright test transcript-render-lag
```

### 内嵌 TUI 布局测试（Embedded TUI）

```bash
pnpm --dir apps/desktop exec playwright test -c playwright.tui.config.ts
```

该套件在 Chromium 与桌面端 WebKit 中通过 Tauri 原生 IPC 及 Host 终端测试端口验证真实 TUI 窗格与 `xterm/FitAddon` 行为，覆盖：

- Inkstone 双面主题下的空白态居中与已有对话布局
- 视口缩放、会话接管（adoption）与返回桌面界面
- 标题栏监控 / `>_` 切换按钮、双主题下选中字符对比度，以及直连原生 Grok 传输层接管（跨两款浏览器共 20 个用例）
- 宽度在反复自适应（fit）时必须紧贴舞台区域，避免首页居中策略使其逐渐缩窄

`e2e/fixtures` 下的夹具不会进入生产构建。窗口性能回归测试还会验证单个 PTY 开启下的 Pi/Grok 反复切换、草稿 DOM 保留、输入框/终端焦点恢复，以及窗口缩放时隐藏终端网格的完整性；夹具仅替换原生进程与 Host I/O，保留真实的 `xterm/FitAddon`、React 与布局计算。

---

## 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PIWIN_E2E_PORT` | `1420` | Vite 监听端口 |
| `PIWIN_E2E_BASE_URL` | `http://127.0.0.1:1420` | 测试访问的 `baseURL` |
| `VITE_PIWIN_E2E_FIXTURES` | 由 Playwright `webServer` 自动注入 | 启用 `#/e2e/primitives` 夹具路由 |

---

## 视觉回归基线

### 基线状态（审计日期：2026-07-27）

`e2e/visual-regression.spec.ts-snapshots/` 下的全部预期截图均已作为**受追踪基线**提交至 Git，干净检出仓库后无需 `--update-snapshots` 即可直接通过测试。`.cursorignore` 中保留了精确的例外规则 `!apps/desktop/e2e/visual-regression.spec.ts-snapshots/*.png`，方便 Agent 与审阅工具直接查看基线截图。

### 截图采集契约

- **标准运行环境**：macOS（`darwin`），使用仓库锁文件固定版本的 Playwright Chromium（`Desktop Chrome` 项目）。
- **预处理参数**：在 Playwright `use` 阶段（页面导航前）预设 `colorScheme: 'dark'`、`reducedMotion: 'reduce'` 与 `deviceScaleFactor: 1`；浅色主题截图须通过页面内产品/根级主题路径切换，严禁在导航后调用 `page.emulateMedia()`。
- **视口声明**：每个测试用例在操作外壳前均须显式声明精确视口。
- **字体栈约束**：系统字体栈属于 macOS 采集契约的一部分，其他平台生成的截图不可直接对比。
- **Mock 边界**：Vite 浏览器测试运行于内存 Mock Host，而非 Tauri/Sidecar IPC；合成路径 `/tmp/piwin-e2e-*` 仅作浏览器 Mock 输入，不代表原生目录选择器可用。
- **遮罩（Mask）纪律**：仅允许遮罩易变的 Host/传输/用量文本；外壳控件、基础原语夹具及主题表面严禁遮罩。
- **像素差异上限**：`maxDiffPixelRatio: 0.02` 为既定噪声上限；切勿放宽该阈值去掩盖刻意改动或未查明的视觉漂移，仅可在多次稳定干净重跑实测后收紧。

### 基线清单

| 用例名称 | 夹具状态 | 预期快照文件 | 视觉验证意图 | 审阅负责人 |
| :--- | :--- | :--- | :--- | :--- |
| `empty shell @1280` | Mock Host 就绪，未打开项目 | `empty-shell-1280-darwin.png` | 静谧工作台核心框体（Quiet Workbench） | repo owner |
| `trusted empty workspace @1280` | 已信任 Mock 项目，空对话 | `trusted-workspace-1280-darwin.png` | 项目与对话区域构图 | repo owner |
| `completed reply @1280` | Mock 回复已完成（非流式） | `chat-complete-1280-darwin.png` | 完整回复记录排版 | repo owner |
| `settings general @1280` | 设置面板开启 | `settings-general-1280-darwin.png` | 真实产品 `@piwin/ui-kit` 控件 | repo owner |
| `narrow shell @800` | 紧凑布局，侧栏开启 | `narrow-sessions-open-800-darwin.png` | 窄屏与侧栏冒烟 | repo owner |
| `compact inspector @820` | 右侧详情检查器视图 | `compact-inspector-820-darwin.png` | 紧凑检查器布局 | repo owner |
| `compact settings @820` | 紧凑设置面板 | `compact-settings-820-darwin.png` | 紧凑设置布局 | repo owner |
| `session menu over inspector @1280` | 会话行浮层菜单开启 | `session-menu-over-inspector-1280-darwin.png` | Portal 浮层堆叠契约 | repo owner |
| `primitive gallery dark @1280` | E2E 夹具路由，深色模式 | `primitive-gallery-dark-1280-darwin.png` | 基础组件状态矩阵 | repo owner |
| `primitive gallery light @1280` | E2E 夹具路由，根回调切换浅色 | `primitive-gallery-light-1280-darwin.png` | 主题与 Provider 收敛一致 | repo owner |
| `primitive portal light @1280` | 夹具画廊浮层菜单开启，浅色 | `primitive-portal-light-1280-darwin.png` | Portal 表面与焦点契约 | repo owner |
| `settings appearance paper @1280` | 设置 → 外观，Inkstone 纸面主题 | `settings-appearance-paper-1280-darwin.png` | 真实产品主题切换流 | repo owner |

### 更新基线截图

仅在标准 macOS 环境下人工审阅 Diff 确认无误后执行：

```bash
pnpm --filter @piwin/desktop e2e -- visual-regression.spec.ts --update-snapshots
```

将新生成的平台专属快照（`*-darwin.png`）随对应测试改动及上述 README 原因一并提交，随后去掉更新参数重跑一次确认纯净通过。

---

## 后续规划

- 基于 Tauri WebDriver / `tauri-driver` 覆盖真实 Host 链路
- 按需接入 CI 任务（在 UI E2E 充分稳定前，仍以 Host 侧 `pnpm e2e:smoke` 作为主门禁）
