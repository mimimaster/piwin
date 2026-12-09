# piwin-devin-compact

> **Devin 风格上下文压缩扩展** — 从 Devin CLI（`devin 3000.2.17`，`agent-ext/src/compactor/*`）逆向还原的 Pi 上下文压缩器。

[English](./README.md) | **简体中文**

---

## 安装

```sh
piwin extension install --local /absolute/path/to/extensions/piwin-devin-compact
```

---

## 核心机制

在手动触发（`/compact`）、达到阈值或上下文溢出压缩时，本扩展会接管并复现 Devin CLI 的压缩管线，替代 Pi 默认摘要器：

1. **按 Devin 历史格式渲染淘汰消息**
   将待丢弃消息渲染为以空行分隔的 `=== MESSAGE {n} - {Role} ===` 区块。其中工具调用体渲染为空，工具返回保留正文（这也是 Devin 摘要习惯引用消息编号而非工具参数的原因）。单条消息超过 `8000` 字节时，沿 UTF-8 字符边界截取前 `4000` 字节 + 末 `4000` 字节，中间插入 `...[N chars truncated]...`。
2. **落盘完整对话历史**
   将**未经删节的完整**对话记录保存至 `~/.piwin/compact/history_<16 hex>.md`（若配置了 `$PIWIN_ROOT`，则写入 `$PIWIN_ROOT/compact/`）。
3. **长文本中段省略（Elision）**
   按 Devin 规则处理送入摘要模型的文本：仅当拼接总长度达到 `200001` 字节及以上时，保留前 `n/2` 条与后 `n/4` 条消息，并在中间插入 `[... {k} messages omitted due to length ...]`。
4. **三轮摘要提示词调用**
   使用当前会话模型发起还原后的三轮摘要对话（系统提示词 + `Conversation to summarize` + `140` 字节指令轮 `"Now summarize the conversation above..."`）。
5. **生成续接消息替换历史**
   以 Devin 格式的续接消息替换原上下文：

   ```text
   You are continuing work from a previous conversation thread. Below is a summary of the previous conversation thread:
   Full conversation history saved at <abs path>.
   Summary:
   <model output, <summary> tags included>

   Here are some files that you edited (and perhaps there were others which were touched via shell script):
    - <path>
   ```

> **兜底机制：** 若摘要器调用失败或返回空内容，处理函数将不返回压缩结果，自动回退交由 Pi 自带压缩逻辑接管。

---

## 字节级还原与 Pi 适配边界

### 1. 字节级还原部分

基于二进制逆向分析及 `2088` 份真实 `history_*.md` 文件与 CLI 会话数据库逐字节对齐验证：

- 摘要器系统提示词、指令轮文案、对话转录格式
- 单条消息 `8000` 字节截断上限、中段省略阈值与首尾保留比例
- 历史记录文件命名规则、替换消息版式与已编辑文件清单区块

**回放实证**：使用本实现对真实会话（`session axiomatic-drill`）的 `131` 条待摘要消息进行重放，生成的摘要器输入载荷与 Devin 完全一致（精确匹配 `187413` 字节），完整转录文件亦与磁盘上的 `history_d2863a6781694a9d.md` 逐字节吻合（`246714` 字节）。

### 2. 针对 Pi 的适配调整

由于 Pi 压缩钩子仅返回单一摘要字符串，以下行为做了适配：

| 差异点 | Devin 原版行为 | Pi 适配实现 |
| :--- | :--- | :--- |
| **Todo 与已加载技能** | 作为独立的 `compact/todo_list` 节点与 `skills-loaded` 消息保留 | 内联前置到续接消息之前 |
| **切分点（Split point）** | 使用 Devin 自研切分启发式 | 直接采用 Pi 传入的 `firstKeptEntryId`（不重复实现切分算法） |
| **聚焦参数** | 无该机制 | 支持 `/compact <text>`，在摘要请求末尾追加一轮聚焦指示 |

---

## 测试与验证

```sh
pnpm test      # 共 17 项单测：提示词字节对齐、转录格式、省略策略、替换消息与接入管线
pnpm typecheck
```
