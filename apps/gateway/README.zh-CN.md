# piwin gateway (relay)

> **内容盲转发中继服务** — 面向 ADR 0101 远程互联架构的自托管端到端加密中继网关。

[English](./README.md) | **简体中文**

---

## 核心定位与安全边界

Host 与远程客户端外壳（Shell）均主动向外连接本中继服务。Gateway 负责校验 Host 身份、为对端分配 `peerId`，并透传端到端加密（E2EE）密文帧。

依据 `AGENTS.md §1.13` 架构约束，Gateway 严格遵循**纯传输层**原则：

- **不导入 Pi**，不承载任何 Agent 运行时
- **不解析 Host 指令**，对业务语义完全透明
- **不持有流量密钥**，无法解密经过中继的用户会话内容
- **最小依赖集**：仅依赖 `@piwin/contracts` 与 `@piwin/host-transport`（由 `scripts/check-package-boundaries.mjs` 强制校验）

完整运维与部署指引请参阅：[docs/guides/remote-relay.md](../../docs/guides/remote-relay.md)。

---

## 开发与打包

```bash
pnpm --filter @piwin/gateway dev            # 使用 tsx src/main.ts serve 启动开发服务
pnpm --filter @piwin/gateway bundle         # 打包产物至 dist/piwin-gateway.mjs
docker build -f apps/gateway/Dockerfile -t piwin-gateway .
```

---

## 模块职责一览

| 模块文件 | 核心职责 |
| :--- | :--- |
| `relay-user-registry.ts` | 定义 `users.json` 数据结构与内存注册表 |
| `relay-registry-store.ts` / `relay-registry-watch.ts` | 注册表的原子读写与文件热重载 |
| `relay-host-session.ts` | 质询认证、双重签名校验、Host 注册接入与帧路由 |
| `relay-peer-session.ts` | 客户端准入控制（未命中返回模糊状态码 `4404`）与 `peer-id` 标记 |
| `relay-rooms.ts` | 维护 `(userId, hostId)` 到 Host 连接及对端客户端集合的映射房间 |
| `relay-limits.ts` | 默认限额、每用户配额与单 IP 速率限制 |
| `relay-server.ts` | HTTP 服务、WebSocket Upgrade 路由、心跳 Ping 与注册表对账 |
| `relay-static.ts` | 在根路径 `/` 提供可选的浏览器外壳静态资源 |
| `relay-admin-cli.ts` / `main.ts` | 提供 `user …` / `host …` 管理命令与 `serve` 服务入口 |
