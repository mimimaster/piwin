#!/usr/bin/env node
/**
 * @file index.ts
 * @description
 * `apps/host` —— 独立部署的 piwin Host 启动入口（整个包唯一的主程序）。
 *
 * 它负责把“大脑”跑起来，启动顺序严格如下：
 *   ① 读取环境变量 → 组装运行模式 / 端口 / 令牌 / 来源白名单等配置；
 *   ② 安全预检：对外暴露地址却没有门禁令牌的配置直接拒绝启动；
 *   ③ 初始化 HostRuntime（产品大脑）与设备工具代理；
 *   ④ 加载设备配对存储，并按 ADR 0101 打开端到端远程通道（直连 + 可选中继）；
 *   ⑤ 启动 HostServer（WebSocket 服务），打印启动横幅与配对二维码；
 *   ⑥ 挂 SIGINT / SIGTERM 钩子，优雅停机时按反向顺序释放资源。
 *
 * 和桌面端（apps/desktop）内嵌的 sidecar 相比，本入口没有界面，
 * 专为 VPS / NAS / 无头服务器 24 小时挂机设计。
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  applyHostNetworkProxyFromConfig,
  applyPiwinPlaywrightBrowsersPath,
  HostRuntime,
} from '@piwin/host-runtime';
import {
  HostDevicePairing,
  HostDevicePairingFileStore,
  HostServer,
  createDeviceToolBrokerForHost,
  openHostRemoteAccessAtRoot,
  type HostConnectionEvent,
  type HostRemoteAccess,
} from '@piwin/host-server';
import { parseHostAllowedOrigins } from './allowed-origins.js';
import { createHostPairingAnnouncement, resolveAdvertisedEndpoint } from './pairing-print.js';
import { findRemoteExposureWithoutToken } from './remote-exposure-guard.js';
import {
  applyRemoteAccessEnvironment,
  createOperatorPairingAnnouncement,
} from './remote-access-startup.js';
import { resolveAgentWorkerScript } from './resolve-agent-worker-script.js';

// ---- ① 环境变量配置读取 ----------------------------------------------
// 运行模式：'rpc' = Agent 跑在独立子进程（隔离崩溃、外部 IDE 客户端用）；
// 其余任意值 = 'sdk'（默认，同进程直连 Pi，延迟最低）。
const mode = process.env.PIWIN_HOST_MODE === 'rpc' ? 'rpc' : 'sdk';
// mock 模式：用假 Agent 跑通全链路（开发/CI 用，不真的调模型）。
const mock = process.env.PIWIN_MOCK === '1';
// 绑定地址：默认只听本机回环 127.0.0.1；想被其他机器连到才改成 0.0.0.0。
const host = process.env.PIWIN_HOST_BIND ?? '127.0.0.1';
// 监听端口：默认 8787，必须在 0–65535 内否则启动即报错。
const port = parsePort(process.env.PIWIN_HOST_PORT) ?? 8787;
// 门禁令牌：远程客户端必须凭它才能连入（手机走配对码，可以不需要它）。
const authTokenRaw = process.env.PIWIN_HOST_TOKEN?.trim();
// Empty PIWIN_HOST_TOKEN= must not enable a token that nothing can satisfy.
// 注意：空字符串会被当作“没设置”，而不是一个永远匹配不上的空令牌。
const authToken =
  authTokenRaw === undefined || authTokenRaw.length === 0 ? undefined : authTokenRaw;
// ---- ② 安全预检：对外暴露却没配令牌 → 拒绝启动 ----------------------
// 详见 remote-exposure-guard.ts： advertisedUrl 指向非本机地址且无令牌时
// 返回错误说明，这里打印后立即退出（exit 1），绝不“先跑起来再说”。
const exposureError = findRemoteExposureWithoutToken({
  advertisedUrl: process.env.PIWIN_HOST_ADVERTISED_URL,
  authToken,
});
if (exposureError !== undefined) {
  console.error(`[piwin-host] ${exposureError}`);
  process.exit(1);
}
// ---- ③ 设备配对开关与运行时初始化 ------------------------------------
// Device pairing is enabled by default unless explicitly disabled with PIWIN_HOST_PAIRING=0.
// 设备配对默认开启；PIWIN_HOST_PAIRING=0 可显式关闭（关闭后手机无法扫码接入）。
const pairingEnabled = process.env.PIWIN_HOST_PAIRING !== '0';
// Admitted clients are the operator. This flag is accepted for compatibility.
// 兼容开关：接入的客户端一律视为“操作者”，扩展激活始终允许，此标志仅保留兼容。
const allowRemoteExtensionActivation = process.env.PIWIN_HOST_ALLOW_EXTENSION_ACTIVATION === '1';
// Host 构建号（用于客户端显示与版本比对），没设就用开发占位号。
const hostBuildId = process.env.PIWIN_HOST_BUILD_ID?.trim() || '0.0.0-dev';
// 最低客户端版本：低于它的旧客户端会被拒绝连接（强制升级手段）。
const minClientVersion = process.env.PIWIN_HOST_MIN_CLIENT_VERSION?.trim() || undefined;
// allowCleartext=1 表示“我知道令牌会走明文 WS，仍然接受”（只限可信内网）。
const allowCleartext = process.env.PIWIN_HOST_ALLOW_CLEARTEXT === '1';
// 浏览器版壳的来源白名单（如 https://ui.example.com 或 *），解析失败启动即报错。
const allowedOrigins = parseHostAllowedOrigins(process.env.PIWIN_HOST_ALLOWED_ORIGINS);
// 静态网页目录：提供浏览器版 piwin 壳；不设则不提供网页端。
const webRootRaw = process.env.PIWIN_HOST_WEB_ROOT?.trim();
const webRoot = webRootRaw === undefined || webRootRaw.length === 0 ? undefined : webRootRaw;
// 解析 piwin 数据根目录（默认 ~/.piwin，可用 PIWIN_ROOT 覆盖；打包版强制 ~/.piwin）。
const piwinRoot = resolvePiwinRoot();
// 让 Playwright 浏览器安装到 piwin 数据目录里，而不是全局缓存。
applyPiwinPlaywrightBrowsersPath(piwinRoot);
// Before any fetch: OAuth, providers and workers all read the resolved proxy.
// 必须在发起任何网络请求前生效：OAuth 订阅、模型提供方、worker 全都会读这份代理。
console.error(`[piwin-host] ${await applyHostNetworkProxyFromConfig(piwinRoot)}`);

// ---- ③' 组装运行时：产品大脑 + 设备工具代理 ----------------------------
// agent-worker 脚本路径：rpc 模式下 Host 会 fork 这个子进程跑 Pi（可选）。
const agentWorkerScript = resolveAgentWorkerScript();
// 设备工具代理：让远程手机可以调用宿主机器的能力（如手机端打开宿主终端）。
const clientToolBroker = await createDeviceToolBrokerForHost(piwinRoot);
// HostRuntime = 产品大脑（host-runtime 包）：会话、权限、任务调度都在里面。
const runtime = new HostRuntime({
  mode,
  mock,
  piwinRoot,
  ...(agentWorkerScript === undefined ? {} : { agentWorkerScript }),
  clientToolExecution: clientToolBroker,
});
const hostInstanceId = runtime.getHostInstanceId();

// ---- ④ 设备配对存储加载 ----------------------------------------------
// 配对信息持久化在 <piwinRoot>/devices/pairing.json，存着已授权设备列表。
let devicePairing: HostDevicePairing | undefined;
let devicePairingStore: HostDevicePairingFileStore | undefined;
if (pairingEnabled) {
  const pairing = new HostDevicePairing();
  const store = new HostDevicePairingFileStore(join(piwinRoot, 'devices', 'pairing.json'));
  try {
    await store.load(pairing);
  } catch (error) {
    // 配对存储损坏 → 不能静默降级（否则授权名单丢失后任何手机都可能配上来），
    // 先释放已创建的 runtime 再退出。
    await runtime.dispose();
    console.error(`[piwin-host] failed to load pairing store: ${toError(error).message}`);
    process.exitCode = 1;
    throw error;
  }
  devicePairing = pairing;
  devicePairingStore = store;
}

// ---- ④' ADR 0101：端到端远程通道（直连 + 可选中继） -------------------
// ADR 0101: the end-to-end channel (direct route + optional relay) rides on device pairing.
// 前提是有设备配对；这一步会加载中继配置（PIWIN_HOST_RELAY_URL 等）并打印状态行。
let remoteAccess: HostRemoteAccess | undefined;
if (devicePairing !== undefined) {
  try {
    const userName = process.env.PIWIN_HOST_USER_NAME?.trim();
    remoteAccess = await openHostRemoteAccessAtRoot({
      piwinRoot,
      pairing: devicePairing,
      ...(userName === undefined || userName.length === 0 ? {} : { defaultUserName: userName }),
      onError: (error) => console.error(`[piwin-host] remote access: ${error.message}`),
    });
    for (const line of await applyRemoteAccessEnvironment(remoteAccess, process.env)) {
      console.log(line);
    }
  } catch (error) {
    await runtime.dispose();
    console.error(`[piwin-host] failed to set up remote access: ${toError(error).message}`);
    process.exitCode = 1;
    throw error;
  }
}

// 明文告警：非回环绑定 + 有令牌但没开 TLS 时提醒运维（不阻塞启动，可显式豁免）。
if (authToken !== undefined && !isLoopbackBind(host) && !allowCleartext) {
  console.warn(
    '[piwin-host] warning: door token will ride a cleartext WebSocket on a non-loopback bind. Prefer Tailscale Serve / TLS reverse proxy, or set PIWIN_HOST_ALLOW_CLEARTEXT=1 for a trusted private network.',
  );
}

// ---- ⑤ 组装并启动 HostServer -----------------------------------------
// HostServer = WebSocket 服务层（host-server 包）：鉴权、命令分发、推送、回放。
// 下面所有 `...(x === undefined ? {} : { x })` 都是“可选字段只在有值时才传”，
// 这是 exactOptionalPropertyTypes 严格模式下的固定写法。
const server = new HostServer({
  runtime,
  mode,
  host,
  port,
  instanceId: hostInstanceId,
  hostBuildId,
  piwinRoot,
  pairingEnabled,
  ...(minClientVersion === undefined ? {} : { minClientVersion }),
  ...(authToken === undefined ? {} : { authToken }),
  ...(allowedOrigins === undefined ? {} : { allowedOrigins }),
  ...(webRoot === undefined ? {} : { webRoot }),
  ...(devicePairing === undefined ? {} : { devicePairing }),
  ...(devicePairingStore === undefined ? {} : { devicePairingStore }),
  ...(remoteAccess === undefined ? {} : { remoteAccess }),
  // 配对码指向前台可达的地址：显式设了 PIWIN_HOST_ADVERTISED_URL 就用它，
  // 让手机扫码时指向与启动二维码相同的地址（反代/内网穿透场景必须设置）。
  // Codes minted from a shell point phones at the same address the startup QR does.
  ...(process.env.PIWIN_HOST_ADVERTISED_URL?.trim()
    ? { pairingAdvertisedEndpoint: process.env.PIWIN_HOST_ADVERTISED_URL.trim() }
    : {}),
  allowRemoteExtensionActivation,
  clientToolBroker,
  onError: (error) => console.error(`[piwin-host] ${error.message}`),
  // 连接生命周期钩子：每次客户端 hello / 关闭都会进来。
  onConnectionEvent: (event) => {
    // 先打一行人读日志（阶段、连接号、设备号、原因等）。
    logConnectionEvent(event);
    // 再通知 runtime 维护“在线设备”计数（驱动手机推送、注意力提醒等）。
    if (event.deviceId && event.phase === 'hello-ok') {
      runtime.noteAuthDeviceConnected(event.deviceId);
    }
    if (event.deviceId && (event.phase === 'close' || event.phase === 'idle-terminate')) {
      runtime.noteAuthDeviceDisconnected(event.deviceId);
    }
  },
});

// ---- ⑤' 启动后的发布阶段：横幅、运维配对码、手机配对二维码 -----------
try {
  const address = await server.start();
  // 启动横幅：地址、运行模式、构建号、是否提供网页端。
  console.log(
    `[piwin-host] listening at ${address.url} (${mode}${mock ? ', mock' : ''}; build=${hostBuildId}${webRoot === undefined ? '' : '; web'})`,
  );
  // 启动端到端通道（直连拨出 + 可选中继拨号）。
  remoteAccess?.start();
  // 运维配对码：尚无任何“操作者”设备时，打印一条 v3 配对链接，
  // 让主人在将要管理这台 Host 的壳（桌面/CLI）上完成首次绑定（约 10 分钟有效）。
  if (remoteAccess !== undefined && devicePairing !== undefined) {
    const operatorAnnouncement = await createOperatorPairingAnnouncement({
      pairing: devicePairing,
      store: devicePairingStore,
      access: remoteAccess,
    });
    if (operatorAnnouncement !== undefined) {
      console.log(operatorAnnouncement);
    }
  }
  // 手机配对二维码：铸一个一次性配对令牌（约 10 分钟过期），落盘后打印
  // 可扫的二维码/链接；失败不阻断启动，只跳过二维码（例如绑定 0.0.0.0
  // 却没设 advertised URL，不知道该印哪个地址）。
  if (devicePairing !== undefined && devicePairingStore !== undefined) {
    try {
      const advertisedEndpoint = resolveAdvertisedEndpoint(
        process.env.PIWIN_HOST_ADVERTISED_URL,
        address.url,
      );
      const minted = devicePairing.mintToken();
      await devicePairingStore.save(devicePairing);
      const announcement = createHostPairingAnnouncement({
        advertisedEndpoint,
        pairingToken: minted.token,
        hostInstanceId,
        expiresAt: minted.expiresAt,
      });
      console.log(announcement.text);
    } catch (error) {
      // Pairing stays on; only the startup QR is skipped (e.g. wildcard bind without an advertised URL).
      console.log(
        `[piwin-host] device pairing on; startup QR skipped: ${toError(error).message}. Pair from Desktop settings, or set PIWIN_HOST_ADVERTISED_URL.`,
      );
    }
  }
} catch (error) {
  await server.stop().catch(() => undefined);
  await runtime.dispose();
  console.error(`[piwin-host] failed to start: ${toError(error).message}`);
  process.exitCode = 1;
}

// ---- ⑥ 优雅停机：反向释放（通道 → 服务 → 大脑） -----------------------
let shuttingDown = false;
const shutdown = async (): Promise<void> => {
  // 幂等保护：SIGINT/SIGTERM 连发或双钩子只执行一次。
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  remoteAccess?.dispose();
  await server.stop();
  await runtime.dispose();
};

process.once('SIGINT', () => {
  void shutdown().catch((error: unknown) => {
    console.error(`[piwin-host] shutdown failed: ${toError(error).message}`);
    process.exitCode = 1;
  });
});
process.once('SIGTERM', () => {
  void shutdown().catch((error: unknown) => {
    console.error(`[piwin-host] shutdown failed: ${toError(error).message}`);
    process.exitCode = 1;
  });
});

/** 把连接事件打成一行日志：phase、连接号、客户端/设备号、关闭码与原因、序号。 */
function logConnectionEvent(event: HostConnectionEvent): void {
  const parts = [
    `phase=${event.phase}`,
    `conn=${event.connectionId}`,
    ...(event.clientId === undefined ? [] : [`client=${event.clientId}`]),
    ...(event.deviceId === undefined ? [] : [`device=${event.deviceId}`]),
    ...(event.code === undefined ? [] : [`code=${event.code}`]),
    ...(event.reason === undefined || event.reason.length === 0 ? [] : [`reason=${event.reason}`]),
    ...(event.seq === undefined ? [] : [`seq=${event.seq}`]),
  ];
  console.log(`[piwin-host] connection ${parts.join(' ')}`);
}

/** 判断绑定地址是否只是本机回环（127.0.0.1 / localhost / ::1）。 */
function isLoopbackBind(bindHost: string): boolean {
  return bindHost === '127.0.0.1' || bindHost === 'localhost' || bindHost === '::1';
}

/**
 * 解析 piwin 数据根目录（所有状态、会话、配对文件都存在它下面）。
 *
 * 优先级：
 * 1. 打包版桌面壳（PIWIN_DESKTOP_BUNDLED=1）强制 ~/.piwin —— 它是用户本地
 *    的一体包 Host，绝不能继承启动它的测试 shell 里的 PIWIN_ROOT；
 * 2. PIWIN_ROOT 环境变量（测试/多实例场景）；
 * 3. 默认 ~/.piwin。
 */
function resolvePiwinRoot(): string {
  // The bundled Desktop is the user's local all-in-one Host. It must never
  // inherit a test root from the shell that launched the app.
  if (process.env.PIWIN_DESKTOP_BUNDLED === '1') {
    return join(homedir(), '.piwin');
  }
  const override = process.env.PIWIN_ROOT?.trim();
  if (override !== undefined && override.length > 0) {
    return override;
  }
  return join(homedir(), '.piwin');
}

/** 解析端口环境变量；空值返回 undefined（用默认端口），越界直接抛错。 */
function parsePort(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new Error('PIWIN_HOST_PORT must be an integer between 0 and 65535');
  }
  return parsed;
}

/** 把 unknown 类型错误规整成 Error，保证日志里永远能拿到 message。 */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown Host error');
}
