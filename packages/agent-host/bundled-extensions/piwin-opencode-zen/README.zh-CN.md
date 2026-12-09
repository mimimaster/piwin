# OpenCode Zen

> **Piwin 内置公共模型 Provider** — 免登录、零私有 API Key 即可体验的免费公共模型入口。

[English](./README.md) | **简体中文**

---

## 来源与版本演进

本内置模块打包集成自 [`mimimaster/piwin-opencode-zen`](https://github.com/mimimaster/piwin-opencode-zen)（commit `16a9c2654d53e03d3135c5bbf10082fd9e5fb293`，版本 `0.2.0`），基于 MIT 协议衍生自 [`ZhiAo1120/pi-opencode-zen`](https://github.com/ZhiAo1120/pi-opencode-zen)（原许可证保留于 `LICENSE`）。

| 版本 | 变更摘要 |
| :--- | :--- |
| `0.2.0` | 从 `mimimaster/piwin-opencode-zen` 引入的基础版本 |
| `0.3.0` | 调整本地品牌标识，并在 `piwin.json` 中补充可用性提示 |
| `0.3.1` | 针对模型误调用仅作协议占位的 `bash`/`read` 声明（当前会话实际未提供该工具）的情况，增加**一次有界纠偏**：被拦截的工具批次既不会执行也不会暴露为可执行工具调用，而是向模型返回错误结果及当前真实可用工具名，使其能顺畅续写（包括直接在对话中返回 HTML）。若再次发起无效调用则按普通报错处理；HTTP 请求失败不会触发该纠偏重试，且两次请求的用量均如实保留统计 |

---

## 安装与目录机制

- **不可变修订安装**：Host 会以既有市场 ID `piwin-mimimaster-opencode-zen` 安装不可变版本，并保留用户原有的启用/禁用状态；全新安装默认自动启用，无需登录或配置私有 API Key。
- **动态目录发现**：在首次启用与手动刷新时，实时拉取 Zen 在线目录并与明确标注免费、协议兼容的 `models.dev` 元数据取交集。插件**不内置**任何模型 ID 或 Token 上限。
- **失败清零语义**：若发现请求失败，将发布空目录并同步覆盖后续会话使用的本地快照，避免展示失效模型。

---

## 可用性说明

> **提示：** 实际模型可用性受官方 IP 限制与当前网络环境影响；`piwin.json` 中携带的提示文案会直接展示在模型设置页面中。
