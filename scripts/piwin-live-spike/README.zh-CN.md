# piwin Live — R1 原生技术探针（Codex 订阅通道）

> **性质说明：** 本目录为面向 ADR 0065 的独立原型验证代码（Spike），**并非**正式产品代码。

[English](./README.md) | **简体中文**

---

## 鉴权与接口验证

```bash
# 填入来自 openai-codex OAuth 的 Access Token（严禁提交到仓库）：
export PIWIN_LIVE_SPIKE_CODEX_TOKEN='…'

pnpm exec tsx scripts/piwin-live-spike/host-call.ts --dry-run
pnpm exec tsx scripts/piwin-live-spike/host-call.test.ts
pnpm exec tsx scripts/piwin-live-spike/host-call.ts --once
pnpm exec tsx scripts/piwin-live-spike/host-call.ts --serve 8787
```

- 请求目标端点为 `chatgpt.com/backend-api/codex/realtime/calls?intent=quicksilver&architecture=avas`，使用模型 `gpt-live-1-codex`（**非** `api.openai.com`）。

---

## 工具委派单元测试

```bash
pnpm exec tsx scripts/piwin-live-spike/sideband-tool-ledger.test.ts
pnpm exec tsx scripts/piwin-live-spike/sideband-tool-protocol.test.ts
```

---

## 桌面端 WebRTC 调试面板

```bash
cd apps/desktop && VITE_PIWIN_LIVE_SPIKE=1 pnpm exec vite --port 1420 --strictPort
# 访问地址：http://127.0.0.1:1420/#/live-spike
```
