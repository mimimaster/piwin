# 上下文溢出研究探针（Context Overflow Research Probes）

> **日期：** `2026-11-06` · **性质：** 本目录仅存放诊断研究产物，**并非**生产环境修复代码。

[English](./README.md) | **简体中文**

---

## 目录产物一览

| 文件 | 用途说明 |
| :--- | :--- |
| `probe.mjs` | 启动真实 Pi SDK 会话，搭配内存合成凭据库、空资源加载器与本地替换的模型流。不请求真实模型补全，也不读取任何真实历史对话 |
| `pi-probe-results.json` | 记录跨 `0.84.2`、`0.84.4`、`0.86.0` 与 `1.5.0` 四个版本的 `12` 组运行结果 |
| `omp-tests.txt` | `32` 项原版 Oh My Pi `18.17.0` 测试最终成功运行的输出日志 |

---

## Pi 复现步骤

传入一个或多个包含 `package.json` 与 `dist/index.js` 的**绝对路径包根目录**：

```sh
node docs/research/agent-context-overflow/probe.mjs \
  --runtime 0.84.2=/absolute/path/to/pi-coding-agent \
  --runtime 1.5.0=/absolute/path/to/another/pi-coding-agent \
  --output /tmp/pi-context-overflow-results.json
```

### 运行约束与判定口径

- **版本匹配**：每个包根目录的实际版本号必须与其标签一致；脚本同时兼容 npm shrinkwrap 嵌套依赖布局。如需隔离对比，请在独立临时 prefix 下禁用 install scripts 安装指定公开版本，**切勿**为跑探针修改项目 lockfile。
- **合成长度门限**：Mock 服务端按确定性规则 `ceil(JSON.stringify(messages).length / 4 + legacy system-prompt length / 4)` 判断是否超出配置窗口并拒绝请求。它**不是真实分词器（Tokenizer）**，生成的用量数字亦为合成值——仅用于在固定字节规则下观测调用时序与恢复逻辑，切勿从重复字符串反推真实模型 Token 数。
- **结果观测口径**：评估一轮对话是否成功应以最后一个 `assistantStops` 事件为准。当前活跃上下文可能已剔除失败尝试，仅看最后一条助手消息会掩盖最终的 Provider 报错。

### 三种探针模式

| 编号 | 模式名称 | 验证场景 |
| :---: | :--- | :--- |
| `1` | `threshold-burst` | 早期历史经摘要压缩后，大体积结果可顺利适配上下文窗口 |
| `2` | `oversized-retained-batch` | 常规压缩后，连续 `9` 条 `120,000` 字符的结果仍可能超出预算 |
| `3` | `oversized-summary` | 超大用户消息导致手动摘要器的输入自身溢出 |

---

## Oh My Pi 测试复现步骤

基准环境配置：源码 Tag `v18.17.0`、npm 包 `@oh-my-pi/pi-agent-core@18.17.0`、Bun `1.4.4`（仅在隔离临时 prefix 下禁用 install scripts 安装核心包及其依赖）。

从该 Tag 原封不动复制以下 4 个原始测试文件至临时测试目录：

- `packages/agent/test/compaction-oversized-input.test.ts`
- `packages/agent/test/shake.test.ts`
- `packages/agent/test/compaction-cut-point.test.ts`
- `packages/agent/test/helpers.ts`

将测试中的 `@oh-my-pi/*` 解析指向对应的已发布包，并将相对路径 `../src` 指向已发布核心包的 `src` 目录后运行：

```sh
bun test test/compaction-oversized-input.test.ts test/shake.test.ts test/compaction-cut-point.test.ts
```

> **说明：** 目录保留的日志为补齐原版 `helpers.ts` 后的最终通过记录。全过程未篡改任何上游测试体或核心实现；本记录亦不对完整的 OMP CLI / 会话维护测试集或 Piwin 自身的 SDK / Worker / 包集成作任何背书。
