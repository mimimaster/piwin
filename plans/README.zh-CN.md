# 脏代码清理计划（Dirty-code Cleanup Plans）

> **审计基准**：基于 `2026-09-24` 在 `76bcd6dd` 工作树上进行的顾问审计（Advisor audit）。
> **写入范围约束**：顾问会话仅允许创建或更新 `plans/**` 下的文件。

[English](./README.md) | **简体中文**

---

## 计划清单

状态枚举：`TODO` | `IN PROGRESS` | `DONE` | `BLOCKED (reason)` | `REJECTED (reason)`

| 编号 | 标题 | 优先级 | 工作量 | 依赖项 | 当前状态 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `001` | 启动回滚时恢复排队的叶子节点（Restore queued-turn leaf on starting rollback） | P1 | S | — | `DONE` |
| `002` | 校验 Worktree 引用并拒绝向上越级检出 | P1 | S | — | `DONE` |
| `003` | 拆分 `desktop-locale.ts` 文案目录与持久化逻辑 | P2 | M | — | `TODO` |
| `004` | 按索引 / 生命周期 / 派生拆分会话产品命令 | P2 | M | — | `TODO` |
| `005` | 按准入关注点拆分 `host-server-support.ts` | P2 | M | — | `TODO` |

---

## 执行与验收门禁

每份计划均自成闭环，按优先级顺序推进：`001` 与 `002` 相互独立，可在并行 Worktree 中执行；`003`–`005` 亦彼此独立。

完成门禁以根 `package.json` 定义的仓库检查为准：

```bash
pnpm --filter @piwin/session test
pnpm --filter @piwin/git test
pnpm --filter @piwin/host-runtime test
pnpm --filter @piwin/host-server test
pnpm --dir apps/desktop exec vitest run
pnpm --filter @piwin/session typecheck
pnpm --filter @piwin/git typecheck
pnpm --filter @piwin/host-runtime typecheck
pnpm --filter @piwin/host-server typecheck
pnpm --dir apps/desktop typecheck
```

> **工作树提示：** 实时工作树中已有其他未提交的 Devin / writer-slot / settings 改动；切勿将它们混入上述清理 Diff，动手前请先核查作用域路径漂移情况。

---

## 已评审并否决（无需拆分）的项目

- **`HostRuntime` 1058 行类**（`packages/host-runtime/src/host-runtime.ts`）：本质是对 `host-runtime-*.ts` 的单行外观门面（Facade）。进一步封装只会制造 API 噪音而非职责拆分；仅当某方法出现真实逻辑时再重估。
- **`packages/host-client` 与桌面端 `HostClient`**：并非重复代码——前者是线协议客户端，后者是 Mock / Live / Remote 多路复用器。合并属于 L/HIGH 级架构调整，不在本次清理范围内。
- **`worker-session-runtime.ts`（约 914 行）**：仅承担单一 Worker 调度关注点，且在行数上限内。
- **`primitives.css`（约 1801 行）**：统一的公共基础原语契约，`empty-state.css` 已完成抽离；按组件族强行拆 CSS 仅属表面修饰。
- **`pi-deepseek-cache/index.ts`（约 1016 行）**：Vendor 引入的 Pi 扩展，不要重新切片。
- **JSON 版 `createTranscriptRecorder`**：已标 `@deprecated` 且仅测试使用，生产环境已使用 `createStoreTranscriptRecorder`，待测试迁移后再移除。
- **Anthropic OAuth 构造器在 `packages/agent-host/src/anthropic-oauth/` 与 `bundled-extensions/pi-anthropic-auth/` 间重复**：确属复制粘贴，但内置副本承担可独立安装的 Pi 扩展入口；去重需先明确「仅 Host 持有 vs Vendor 随包」决策，不在本轮处理。
- **`flashcards/study/goto` / Gemini 工具调用抛异常**：属于诚实的 `not-implemented` 契约拒绝，而非假装成功。
- **Windows bash 探测 / writer-slot 池**：近期新增特性，并非遗留脏代码。
- **应用层 → Pi 导入禁令**：当前工作树干净（不存在 `apps/*` → `@earendil-works/pi-*` 越界导入）。

---

## 遗留待清理项（本轮不立项）

留待下一轮顾问扫描处理；切勿将 `001`–`005` 范围扩大来覆盖以下文件：

| 文件路径 | 行数 | 暂缓原因 |
| :--- | ---: | :--- |
| `apps/desktop/src/EnhancedMarkdownView.tsx` | 1662 | 含两套渲染器 + 解析器；复杂度 L/MED，需单独开立计划 |
| `apps/desktop/src/host-request-adapters.ts` | 1066 | 面板路由总机；待 `003` 稳定语言包改动后再拆 |
| `apps/desktop/src/host-client.ts` | 1074 | 传输多路复用器；此处不要与 `@piwin/host-client` 合并 |
| `apps/desktop/src/hooks/use-active-document.ts` | 1057 | 规划器已抽离，余下为 I/O 分支 |
| `apps/desktop/src/file-tree-panel.tsx` | 1045 | 预览逻辑与树组件仍写在一起 |
| `apps/desktop/src/composer-card.tsx` | 1013 | 工具栏 / 斜杠 / `@` 补全已拆出 |
| `packages/mcp/src/mcp-lifecycle-manager.ts` | 1002 | 排空与关闭不变量复杂，拆分风险 MED |
| `packages/host-runtime/src/subscription-auth-service.ts` | 995 | 登录状态机，在上限内且关注点单一 |
| `apps/desktop/e2e/shell.spec.ts` | — | 过时的 Automation E2E（点击隐藏导航且缺少 `cron-name-input`）；属快速 S 级修复（重写或删除针对 `automation-enabled-switch` / deep-link `agent` 的测试），非千行大文件问题 |

> **附注：** 超过 1000 行的生成字体 CSS（`fonts-noto-serif-sc-*.css`）或已按区域切分的样式（`inkstone/tool-timeline.css`、`inkstone/sidebar.css`）不算代码堆积；`apps/desktop/src/e2e/chain-showcase-fixture.ts` 属纯测试夹具（豁免行数上限）。
