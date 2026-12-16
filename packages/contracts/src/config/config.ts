/**
 * @module config
 * 存储在 `~/.piwin` 下的产品级顶层配置类型、默认值与校验/归一化函数。
 * 汇总模型提供商、上下文压缩、后台进程/Job、子代理并发与进程池、执行准入、会话驻留策略、视觉委派、桌面恢复状态及各功能模块设置，供 Host、CLI 和 Desktop 共用。
 */
/** Product config shapes stored under ~/.piwin */

import {
  DEFAULT_FETCH_CACHE_TTL_MS,
  DEFAULT_FETCH_FALLBACK,
  DEFAULT_FETCH_RETURN_MAX_CHARS,
  DEFAULT_FETCH_STORE_MAX_CHARS,
  DEFAULT_SEARCH_ROUTE_POLICY,
  DEFAULT_SEARCH_NATIVE_TIMEOUT_MS,
  type WebConfig,
} from '../tools/web.js';
import type { SkillsConfig } from '../extensions/skills.js';
import type { ExtensionsConfig } from '../extensions/extensions.js';
import type { PromptsConfig } from '../prompts/prompts.js';
import type { SystemPromptsConfig } from '../prompts/system-prompts.js';
import type { NotesConfig } from '../knowledge/notes.js';
import type { FlashcardsConfig } from '../knowledge/flashcards.js';
import type { KnowledgeConfig } from '../knowledge/knowledge.js';
import type { AutomationConfig } from './automation.js';
import type { MarketplaceConfig } from '../extensions/marketplace-registry.js';
import type { PermissionConfig } from './permission.js';
import type { WalkthroughConfig } from '../run/walkthrough.js';
import type { HealthConfig } from '../health/health-summary.js';
import type { CodeSearchConfig } from '../tools/code-search.js';
import type { ArtifactConfig } from '../artifact/artifact.js';
import type { BrowserWorkbenchConfig } from '../browser/browser-workbench-config.js';
import type { CodemodeConfig } from '../tools/codemode.js';
import type { ModelRef, SessionScope, ThinkingLevel } from '../host/host.js';
import type { SubagentProfileSettings } from '../subagent/subagent-profile.js';
import type { OrchestrationSchemeSettings } from '../subagent/orchestration-scheme.js';
import type { RemoteConfig } from '../remote/remote.js';
import type { NetworkConfig } from '../remote/network-proxy.js';
import type { ReplyWriterConfig } from '../prompts/reply-writer.js';
import type { SessionLifecycleConfig } from '../session/session-lifecycle.js';
import type { SessionColdStorageConfig } from '../session/session-cold-storage.js';
import type { DesktopMemorySettings } from '../artifact/desktop-memory.js';
import type { FeatureModulesConfig } from '../modules/feature-modules.js';

export * from './config-providers.js';
import type { ModelProviderConfig } from './config-providers.js';

/** 将上下文压缩摘要交给独立模型（如轻量低价模型）生成的委派配置。 */
/** Configuration for routing context compaction to a dedicated delegated model. */
export type CompactionDelegationConfig = {
  /** Whether compaction delegation is active. */
  enabled: boolean;
  /** Target chat model used to generate compaction summaries when enabled. */
  model?: ModelRef;
};

/** 产品级上下文压缩默认设置（在新建活跃会话且无会话级覆盖时生效）。 */
/** Product-level compaction defaults (applied when a live session is ready). */
export type CompactionConfig = {
  /**
   * Applied when a new live session is created if no session override.
   * Default true.
   */
  autoEnabledDefault: boolean;
  /**
   * When true, host may append a system note to product transcript after compact.
   * Default false (banner-only).
   */
  writeTranscriptNote?: boolean;
  /** Optional dedicated model override for compaction summarization. */
  delegation?: CompactionDelegationConfig;
};

/** Windows 平台 Git Bash 引导提示的应答状态（仅记录用户是否拒绝，不保存路径，每次启动动态检测）。 */
/**
 * Windows bash tool offer state. The shell itself is never configured: it is
 * detected on every launch, so a Git Bash installed later — by any route —
 * takes effect without touching config. This records only that the offer was
 * answered.
 */
export type ShellConfig = {
  /** True once the user declined the Git Bash offer. Suppresses the offer only. */
  windowsBashOfferDeclined?: boolean;
};

/** 持久化 Job 策略配置（沿用历史 `process` 键名）；运行中的进程状态由 JobRecord/JobController 管理。 */
/**
 * Persisted Job settings retained under the historical `process` config key.
 * Runtime lifecycle data belongs to JobRecord/JobController, not this config.
 */
export type ProcessConfig = {
  /** 是否启用受管进程/Job 能力。 */
  enabled?: boolean;
  /** Admission cap for concurrently active Jobs. */
  maxProcesses?: number;
  /** Default lifetime choice for manually configured process tools. */
  killOnSessionEnd?: boolean;
  /** Whether Host disposal stops remaining Jobs. */
  killOnHostDispose?: boolean;
};

/** 创建默认的受管进程/Job 配置（默认启用，上限 8，Host 销毁时清理）。 */
export function createDefaultProcessConfig(): ProcessConfig {
  return {
    enabled: true,
    maxProcesses: 8,
    killOnSessionEnd: false,
    killOnHostDispose: true,
  };
}

/** 思考强度相关产品开关（含 Ultra 档位显式开启与宿主共享默认思考档位）。 */
/** Product opt-in for the enhanced Ultra composer effort stop. */
export type ThinkingConfig = {
  /** 是否允许在输入框中选用增强的 Ultra 思考档位。 */
  ultraEnabled: boolean;
  /** Host-shared default thinking stop. Composer chrome stays in this window. */
  defaultLevel?: ThinkingLevel;
};

/**
 * `PiwinConfig.subagents` 下的子代理配置。
 * 档案通过 `ModelRef` 引用 `providers` 中已有模型，并统一管理并发上限、进程隔离与并行写 worktree 策略。
 */
/**
 * Settings-backed subagent configuration stored under `PiwinConfig.subagents`.
 *
 * Profiles reference `ModelRef` values already configured in
 * `PiwinConfig.providers`; they never define providers or models. Parallel
 * execution limits and isolation policy live here so there is no second
 * parallelism configuration store.
 */
export type SubagentConfig = {
  /** User-authored profiles. Built-ins are merged by the Host at resolution time. */
  profiles: SubagentProfileSettings[];
  /** Default profile id used when a caller omits `profileId`. */
  defaultProfileId?: string;
  /** Model for new freehand read-only model-facing subagents; omitted inherits the parent. */
  freehandReadonlyModel?: ModelRef;
  /**
   * 同时运行的子代理上限（跨所有批次）。同时决定 worker 进程池大小
   * `deriveWorkerPoolSize(N) = N + 1`（预留 1 个主会话槽位，上限 `ABSOLUTE_MAX_RESIDENT_RUNTIMES`）与
   * supervisor 进程上限 `deriveSupervisorMaxWorkers(N) = 池 + 1`（+1 为运行时替换/压缩切换余量）。
   */
  maxConcurrency: number;
  /** Hard ceiling on total tasks in one batch request. */
  maxTasksPerRun: number;
  /** Whether process isolation is required for parallel runs. */
  processIsolation: 'required' | 'best-effort';
  /** Whether parallel writes are allowed (worktree-only) or disabled. */
  parallelWritePolicy: 'worktree-only' | 'disabled';
  /** Explicit consent policy for dirty-base parallel writes. */
  dirtyBasePolicy: 'ask' | 'bypass';
  /** User-authored orchestration schemes (builtins merged at resolve time). */
  schemes?: OrchestrationSchemeSettings[];
  /**
   * Auto: a sidekick candidate above either bound needs an independent
   * reviewer. Omitted fields use the builtin default (5 files / 300 lines).
   */
  leadReviewLimit?: { maxFiles?: number; maxChangedLines?: number };
};

/** 默认子代理最大并发数（4）。 */
/** Default `subagents.maxConcurrency` (user-facing parallel child ceiling). */
export const DEFAULT_SUBAGENT_MAX_CONCURRENCY = 4;

/** 生成 `PiwinConfig.subagents` 缺失或部分缺失时的安全默认配置。 */
/** Safe defaults for `PiwinConfig.subagents` when absent or partial. */
export function createDefaultSubagentConfig(): SubagentConfig {
  return {
    profiles: [],
    maxConcurrency: DEFAULT_SUBAGENT_MAX_CONCURRENCY,
    maxTasksPerRun: 8,
    processIsolation: 'required',
    parallelWritePolicy: 'worktree-only',
    dirtyBasePolicy: 'ask',
  };
}

/** 本地 Host 的执行准入配置：限制同时运行的对话轮次/子代理任务数量，并设置可用内存下限，防止单次 shell 扇出（如 `pnpm test`）触发 OOM。 */
/**
 * Product execution admission (local Host). Caps simultaneous leaf Runs
 * (`session-turn` / `subagent-task`), not Session count or Worker count.
 */
export type ExecutionConfig = {
  /** Default 8. Legal range 1–8 in v1. */
  maxConcurrentRuns: number;
  /**
   * Available-memory floor in MiB. A shell tool call is refused while system
   * available memory is below this, so the model serializes instead of the
   * machine thrashing. `0` disables the gate.
   *
   * Why this exists (2026-09-12): `maxConcurrentRuns` counts Runs and
   * `process.maxProcesses` counts Jobs, so a single `bash` call running
   * `pnpm test` scored 1 against both while forking ten ~1 GiB vitest workers.
   * Nothing in the product measured the fan-out inside one tool call, and the
   * machine hit out-of-application-memory with every quota still green.
   */
  minAvailableMemoryMiB: number;
};

/** 本地 Host 默认同时执行的对话轮次/子代理任务上限（8）。 */
/** Default simultaneous leaf executions on a local Host. */
export const DEFAULT_MAX_CONCURRENT_RUNS = 8;

/** v1 版本 {@link ExecutionConfig.maxConcurrentRuns} 的最大上限（8）。 */
/** v1 product safety ceiling for {@link ExecutionConfig.maxConcurrentRuns}. */
export const MAX_CONCURRENT_RUNS = 8;

/** 默认 shell 工具准入可用内存下限（2048 MiB），避免单次测试/类型检查扇出耗尽内存。 */
/**
 * Default shell admission floor. One full-repo typecheck peaked at 2.2 GiB and
 * one desktop vitest run at ~1.5 GiB on the 2026-09-12 machine, so 2 GiB is the
 * smallest floor that still refuses the state that preceded the incident
 * (1.25 GiB available) without tripping during ordinary work.
 */
export const DEFAULT_MIN_AVAILABLE_MEMORY_MIB = 2048;

/** {@link ExecutionConfig.minAvailableMemoryMiB} 允许配置的最大上限（16384 MiB）。 */
/** Upper bound for {@link ExecutionConfig.minAvailableMemoryMiB}. */
export const MAX_MIN_AVAILABLE_MEMORY_MIB = 16384;

/** 创建默认执行准入配置。 */
export function createDefaultExecutionConfig(): ExecutionConfig {
  return {
    maxConcurrentRuns: DEFAULT_MAX_CONCURRENT_RUNS,
    minAvailableMemoryMiB: DEFAULT_MIN_AVAILABLE_MEMORY_MIB,
  };
}

/**
 * 将用户填写的执行准入配置整理到合法区间并补齐缺省值。
 * `maxConcurrentRuns` 限制在 `[1, MAX_CONCURRENT_RUNS]`，`minAvailableMemoryMiB` 限制在 `[0, MAX_MIN_AVAILABLE_MEMORY_MIB]`（`0` 表示关闭内存门禁）。
 */
/** Clamp a user-provided execution block; omitted fields fall back to defaults. */
export function normalizeExecutionConfig(
  input: Partial<ExecutionConfig> | undefined,
): ExecutionConfig {
  const defaults = createDefaultExecutionConfig();
  const runs = input?.maxConcurrentRuns;
  const floor = input?.minAvailableMemoryMiB;
  return {
    maxConcurrentRuns:
      runs === undefined || !Number.isFinite(runs)
        ? defaults.maxConcurrentRuns
        : Math.max(1, Math.min(MAX_CONCURRENT_RUNS, Math.floor(runs))),
    // 0 is a real value here (gate off), so it must survive the clamp.
    minAvailableMemoryMiB:
      floor === undefined || !Number.isFinite(floor)
        ? defaults.minAvailableMemoryMiB
        : Math.max(0, Math.min(MAX_MIN_AVAILABLE_MEMORY_MIB, Math.floor(floor))),
  };
}

/** 桌面端输入框可恢复的模型与思考强度选择（仅作用于 Desktop composer 的下一轮对话）。 */
/** Restorable desktop navigation state, stored with the product config. */
export type DesktopComposerProfile = {
  /** Per-next-turn model selection for the Desktop composer only. */
  model?: ModelRef;
  /** Per-next-turn thinking selection for the Desktop composer only. */
  thinkingLevel?: ThinkingLevel;
};

/** 桌面端外观模式、明暗主题配色与壁纸配置，用于同步至远程或移动端客户端。 */
export type DesktopAppearanceSync = {
  appearanceMode?: 'system' | 'light' | 'dark';
  lightTheme?: {
    preset?: string;
    background?: string;
    foreground?: string;
    accent?: string;
  };
  darkTheme?: {
    preset?: string;
    background?: string;
    foreground?: string;
    accent?: string;
  };
  wallpaper?: {
    /** Base64 data URL or remote media path/URL */
    url?: string;
    blur?: number;
    dim?: number;
    opacity?: {
      backdrop?: number;
      sidebar?: number;
      stage?: number;
      rightPanel?: number;
    };
  };
};

/** 桌面端重启后恢复的导航位置、输入框模型偏好、默认编排方案和外观同步配置。 */
export type DesktopRestoreConfig = {
  composerProfile?: DesktopComposerProfile;
  lastSession?: {
    sessionId: string;
    scope: SessionScope;
  };
  /**
   * Scheme preselected on the Desktop composer when a new conversation starts.
   * Omitted means Off. Existing conversations keep their own choice.
   */
  defaultOrchestrationSchemeId?: string;
  /** Synchronized appearance & wallpaper for remote / mobile clients. */
  appearance?: DesktopAppearanceSync;
};

/** 产品级会话行为配置（`PiwinConfig.session`），涵盖自动命名、运行时驻留回收、归档生命周期与冷存储。 */
/** Product session behavior config under `PiwinConfig.session`. */
export type SessionConfig = {
  /** When true (default), host auto-names sessions after first exchange. */
  autoName?: boolean;
  /**
   * Session runtime residency retention policy (ADR 0040). Omitted fields
   * select the adaptive defaults; settings may only tighten the budgets.
   * There is no persisted "unbounded" mode.
   */
  runtimeRetention?: SessionRuntimeRetentionConfig;
  /** Explicit, plan-before-apply durable session archive policy. */
  lifecycle?: SessionLifecycleConfig;
  /** Manual cold-storage backup / offload / restore. Default disabled. */
  coldStorage?: SessionColdStorageConfig;
};

/** 创建默认会话配置（默认开启首轮后自动命名）。 */
export function createDefaultSessionConfig(): SessionConfig {
  return { autoName: true };
}

/** 会话运行时驻留策略（ADR 0040 §3），限制常驻运行时数量、空闲存活时间和内存高水位线。 */
/**
 * Normalized session runtime retention policy (ADR 0040 §3).
 *
 * Durable session records and live Agent runtimes are separate authorities.
 * This shape bounds how many runtimes stay resident, how long they may stay
 * idle, and the memory budget before the Host evicts idle runtimes.
 */
export type SessionRuntimeRetentionConfig = {
  /** Default 600. Zero means do not retain an idle runtime. */
  idleTtlSeconds: number;
  /** Default 2. Idle runtimes above this count are LRU candidates immediately. */
  maxIdleRuntimes: number;
  /** Omitted means derived from `execution.maxConcurrentRuns`. Never from Worker or Sub Agent quotas. */
  maxResidentRuntimes?: number;
  /** Omitted means an adaptive Host + worker RSS budget. */
  memoryHighWaterMiB?: number;
};

/** 默认空闲运行时驻留时长（600 秒，ADR 0040 §3）。 */
/** Default idle retention window (10 minutes, ADR 0040 §3). */
export const DEFAULT_IDLE_TTL_SECONDS = 600;

/** 默认允许保留的最大空闲运行时数量（2，超出即触发 LRU 驱逐）。 */
/** Default maximum idle runtimes kept resident (ADR 0040 §3). */
export const DEFAULT_MAX_IDLE_RUNTIMES = 2;

/** 常驻运行时数量的上限（8）。 */
/** Absolute ceiling on resident runtimes (ADR 0040 §3). */
export const ABSOLUTE_MAX_RESIDENT_RUNTIMES = 8;

/** Worker 进程池中为前台/主会话固定预留的槽位数（1）。 */
/** Foreground/main-session slots reserved inside the worker process pool. */
export const WORKER_POOL_FOREGROUND_RESERVE = 1;

/** Supervisor 在进程池之外额外预留的替换/压缩切换余量（1），不计入面向用户的池大小。 */
/**
 * Extra supervisor process slots beyond the pool for generational replacement /
 * compaction-candidate overlap. Not shown as the user-facing pool size.
 */
export const WORKER_REPLACEMENT_HEADROOM = 1;

/**
 * Normalize a caller-supplied maxConcurrency: non-finite or below 1 falls back
 * to {@link DEFAULT_SUBAGENT_MAX_CONCURRENCY}; otherwise floor to an integer ≥ 1.
 */
function normalizeMaxConcurrency(maxConcurrency: number): number {
  if (!Number.isFinite(maxConcurrency) || maxConcurrency < 1) {
    return DEFAULT_SUBAGENT_MAX_CONCURRENCY;
  }
  return Math.max(1, Math.floor(maxConcurrency));
}

/**
 * 根据子代理最大并发数 `N` 推导 Worker 进程池上限：
 * `clamp(N + WORKER_POOL_FOREGROUND_RESERVE, 2, ABSOLUTE_MAX_RESIDENT_RUNTIMES)`。
 */
/**
 * Worker process pool ceiling from subagent maxConcurrency N:
 * `clamp(N + WORKER_POOL_FOREGROUND_RESERVE, 2, ABSOLUTE_MAX_RESIDENT_RUNTIMES)`.
 */
export function deriveWorkerPoolSize(maxConcurrency: number): number {
  const n = normalizeMaxConcurrency(maxConcurrency);
  return Math.max(2, Math.min(ABSOLUTE_MAX_RESIDENT_RUNTIMES, n + WORKER_POOL_FOREGROUND_RESERVE));
}

/** 计算 Supervisor 允许的进程总数上限（进程池大小 + 切换余量 {@link WORKER_REPLACEMENT_HEADROOM}）。 */
/**
 * Supervisor process cap = pool + {@link WORKER_REPLACEMENT_HEADROOM}
 * (replacement headroom; normal path should not reach it).
 */
export function deriveSupervisorMaxWorkers(maxConcurrency: number): number {
  return deriveWorkerPoolSize(maxConcurrency) + WORKER_REPLACEMENT_HEADROOM;
}

/**
 * 推导实际生效的子代理并发配额（受进程池扣除前台预留槽位后的剩余容量约束）。
 */
/**
 * Effective subagent quota:
 * `Math.min(N, deriveWorkerPoolSize(N) - WORKER_POOL_FOREGROUND_RESERVE)`.
 */
export function deriveSubagentQuota(maxConcurrency: number): number {
  const n = normalizeMaxConcurrency(maxConcurrency);
  return Math.min(n, deriveWorkerPoolSize(n) - WORKER_POOL_FOREGROUND_RESERVE);
}

/** 自适应 RSS 内存高水位占系统总内存的比例（25%）。 */
/** Adaptive RSS high water: 25% of system memory. */
export const MEMORY_HIGH_WATER_RATIO = 0.25;

/** 自适应 RSS 高水位的钳制下限（512 MiB）。 */
/** Adaptive RSS high water clamp lower bound (MiB). */
export const MIN_MEMORY_HIGH_WATER_MIB = 512;

/** 自适应 RSS 高水位的钳制上限（2048 MiB）。 */
/** Adaptive RSS high water clamp upper bound (MiB). */
export const MAX_MEMORY_HIGH_WATER_MIB = 2048;

/** 内部内存回收低水位目标占高水位的比例（80%）。 */
/** Internal low-water target is 80% of the high water (MiB). */
export const MEMORY_LOW_WATER_RATIO = 0.8;

/** 存在常驻运行时时触发空闲巡检回收的周期（30 秒）。 */
/** Idle sweep interval while at least one runtime is resident (30s). */
export const RESIDENCY_SWEEP_INTERVAL_MS = 30_000;

/**
 * 将用户填写的会话运行时驻留配置整理到合法范围。
 * 缺失字段补默认值，未填写的可选预算字段保持省略以启用自适应策略。
 */
/** Strict normalization/clamping for a user-provided retention config. */
export function normalizeSessionRuntimeRetentionConfig(
  input: Partial<SessionRuntimeRetentionConfig> | undefined,
): SessionRuntimeRetentionConfig {
  const idleTtlSeconds = clampNonNegativeInt(input?.idleTtlSeconds, DEFAULT_IDLE_TTL_SECONDS);
  const maxIdleRuntimes = clampNonNegativeInt(input?.maxIdleRuntimes, DEFAULT_MAX_IDLE_RUNTIMES);
  const result: SessionRuntimeRetentionConfig = {
    idleTtlSeconds,
    maxIdleRuntimes,
  };
  if (input?.maxResidentRuntimes !== undefined) {
    result.maxResidentRuntimes = clampPositiveInt(
      input.maxResidentRuntimes,
      ABSOLUTE_MAX_RESIDENT_RUNTIMES,
    );
  }
  if (input?.memoryHighWaterMiB !== undefined) {
    result.memoryHighWaterMiB = clampMemoryMiB(input.memoryHighWaterMiB);
  }
  return result;
}

/** 按系统总内存计算自适应内存高水位：取 25% 并限制在 512–2048 MiB 之间（如 16 GiB 机器为 2048 MiB）。 */
/**
 * Derive the adaptive memory high water from system memory.
 * 25% of system memory clamped to 512–2048 MiB.
 */
export function deriveMemoryHighWaterMiB(systemMemoryMiB: number): number {
  return clampMemoryMiB(Math.round(systemMemoryMiB * MEMORY_HIGH_WATER_RATIO));
}

/** 根据内存高水位推导内部低水位回收目标（高水位的 80%）。 */
/** Derive the internal low-water target from the high water (80%). */
export function deriveMemoryLowWaterMiB(highWaterMiB: number): number {
  return Math.round(highWaterMiB * MEMORY_LOW_WATER_RATIO);
}

function clampNonNegativeInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

function clampPositiveInt(value: number, ceiling: number): number {
  if (!Number.isFinite(value)) {
    return ceiling;
  }
  return Math.max(1, Math.min(ceiling, Math.floor(value)));
}

function clampMemoryMiB(value: number): number {
  if (!Number.isFinite(value)) {
    return MAX_MEMORY_HIGH_WATER_MIB;
  }
  return Math.max(
    MIN_MEMORY_HIGH_WATER_MIB,
    Math.min(MAX_MEMORY_HIGH_WATER_MIB, Math.floor(value)),
  );
}

/** 图像生成功能默认配置（独立于对话默认模型）。 */
export type ImageGenerationConfig = {
  /** Default model for image generation (independent from chat default). */
  defaultModel?: ModelRef;
};

/** 视频生成功能默认配置（独立于对话与生图默认模型）。 */
export type VideoGenerationConfig = {
  /** Default model for video generation (independent from chat/image defaults). */
  defaultModel?: ModelRef;
};

/** 产品级语音能力（ASR / TTS / Live 实时语音）默认模型配置，音频数据本身仅驻留内存不落盘。 */
/** Product-level speech model defaults. Audio is transient and never persisted here. */
export type SpeechConfig = {
  /** Desktop voice-input model selection. */
  asr?: {
    defaultModel?: ModelRef;
    language?: string;
  };
  /** Reserved for a future text-to-speech playback surface. */
  tts?: {
    defaultModel?: ModelRef;
    voice?: string;
  };
  /**
   * piwin Live (ADR 0065). `enabled` is ignored leftover; start/stop lives on
   * the composer. `voice` is a legacy Codex fallback — read only until the
   * next successful save writes `byProvider.openai-codex.voice`.
   */
  live?: {
    enabled?: boolean;
    providerId?: string;
    byProvider?: Record<string, Record<string, string>>;
    voice?: string;
  };
};

/**
 * 纯文本主模型的视觉委派配置：在主对话轮次前由具备视觉能力的辅助模型先描述输入框图片（默认关闭）。
 */
/**
 * Text-only primary model: describe composer images via a vision model
 * before the main turn (Spec vision-delegation D1). Default off.
 */
export type VisionDelegationConfig = {
  /** Default false. */
  enabled: boolean;
  /**
   * Vision model used for descriptions. Should be a configured model with
   * `input` including `image`. Invalid configs are treated as disabled + warn.
   */
  model?: ModelRef;
  /** Override system prompt for the vision describe call. */
  systemPrompt?: string;
  /** Default 30_000. */
  timeoutMs?: number;
  /** Default true. */
  cacheEnabled?: boolean;
};

/**
 * piwin 顶层持久化配置结构（存储在 `~/.piwin`），包含 Host 运行模式、模型提供商、媒体、权限及各功能模块设置。
 */
export type PiwinConfig = {
  /** Pi 宿主运行模式：`sdk`（进程内）或 `rpc`（独立进程）。 */
  hostMode: 'sdk' | 'rpc';
  /** 是否启用模拟代理（仅用于测试或离线演示）。 */
  agentMock?: boolean;
  /** 已配置的模型提供商列表。 */
  providers: ModelProviderConfig[];
  /** 全局默认对话提供商 ID。 */
  defaultProviderId?: string;
  /** 全局默认对话模型 ID。 */
  defaultModelId?: string;
  /** 思考强度相关开关与默认档位。 */
  thinking?: ThinkingConfig;
  /** 桌面端重启恢复与外观同步配置。 */
  desktop?: DesktopRestoreConfig;
  /** 媒体粘贴与存储限制配置。 */
  media: {
    /** 单次粘贴图片/媒体的最大字节数。 */
    maxPasteBytes: number;
    /** 允许接入的媒体 MIME 类型白名单。 */
    allowedMimeTypes: string[];
  };
  /** Artifact 沙箱与大小策略配置。 */
  artifact: ArtifactConfig;
  web?: WebConfig;
  skills?: SkillsConfig;
  extensions?: ExtensionsConfig;
  prompts?: PromptsConfig;
  /** Custom system prompt presets, defaults, and built-in slot overrides. */
  systemPrompts?: SystemPromptsConfig;
  compaction?: CompactionConfig;
  /** Windows Git Bash offer state. Absent means never answered. */
  shell?: ShellConfig;
  /** Managed process registry (CE-PROC). */
  process?: ProcessConfig;
  /** Product session behavior. */
  session?: SessionConfig;
  /** Notes library + local-first RAG (ADR 0018). */
  notes?: NotesConfig;
  /** Flashcards + FSRS review (ADR 0018). */
  flashcards?: FlashcardsConfig;
  /** Doc Cards / shared knowledge providers (unwired until runtime maps notes.embedding). */
  knowledge?: KnowledgeConfig;
  /** CE-CRON / CE-HOOK (default disabled). */
  automation?: AutomationConfig;
  /** CE-HUB registry source toggles. */
  marketplace?: MarketplaceConfig;
  /** Image generation config (default model, future options). */
  imageGeneration?: ImageGenerationConfig;
  /** Video generation config (default model, future options). */
  videoGeneration?: VideoGenerationConfig;
  /** Speech model defaults; ASR is used by Desktop voice input. */
  speech?: SpeechConfig;
  /** Text-only vision delegation (composer images). */
  visionDelegation?: VisionDelegationConfig;
  /**
   * Built-in `code_search` tool (Devin Fast Context-aligned). Registered per
   * session only when `enabled`; see `docs/plans/2026-09-19-builtin-code-search.md`.
   */
  codeSearch?: CodeSearchConfig;
  /** Post-turn rewrite of the visible assistant reply (spec: reply-writer). */
  replyWriter?: ReplyWriterConfig;
  /** Permission policy mode and rule sets (ADR 0019). */
  permissions?: PermissionConfig;
  /** Walkthrough generation settings (spec §6.1). */
  walkthrough?: WalkthroughConfig;
  /** Stored Apple Health summaries and the scheduled digest (ADR 0062 M2). */
  health?: HealthConfig;
  /** Settings-backed subagent profiles and parallel execution limits. */
  subagents?: SubagentConfig;
  /** Leaf-run execution admission. Omitted config normalizes to 8. */
  execution?: ExecutionConfig;
  /** Personal remote gateway (ADR 0027). Default off; W4 future. */
  remote?: RemoteConfig;
  /** Host outbound proxy (ADR 0091). Omitted inherits the launch environment. */
  network?: NetworkConfig;
  /**
   * Host-owned browser workbench (ADR 0020). Omitted means headless Chromium
   * with the default profile. `cdpEndpoint` is an explicit loopback Playwright
   * `connectOverCDP` target; Chrome daily-session autoConnect is not this field.
   */
  browser?: BrowserWorkbenchConfig;
  /** Opt-in read-only Codemode scripts. Omitted normalizes to disabled. */
  codemode?: CodemodeConfig;
  /** Desktop memory observability/reclamation policy. Omitted means app defaults. */
  memory?: DesktopMemorySettings;
  /** Official optional feature modules preferences (ADR 0106). */
  modules?: FeatureModulesConfig;
};

export type { BrowserFastDeciderConfig, BrowserWorkbenchConfig } from '../browser/browser-workbench-config.js';

/** 创建默认的上下文压缩配置（默认启用自动压缩，仅横幅提示不写对话备注）。 */
export function createDefaultCompactionConfig(): CompactionConfig {
  return {
    autoEnabledDefault: true,
    writeTranscriptNote: false,
  };
}

/** 创建默认的联网搜索与网页抓取配置（默认关闭搜索提供商，抓取走 supermarkdown 并屏蔽本地回环前缀）。 */
export function createDefaultWebConfig(): WebConfig {
  return {
    searchProvider: 'none',
    searchApiKeyEnv: '',
    searchMaxResults: 10,
    searchTimeoutMs: 15000,
    searchNativeTimeoutMs: DEFAULT_SEARCH_NATIVE_TIMEOUT_MS,
    searchSources: [],
    searchStrategy: { mode: 'parallel', perSourceTimeoutMs: 8000 },
    searchRoutePolicy: DEFAULT_SEARCH_ROUTE_POLICY,
    fetchProvider: 'supermarkdown',
    fetchApiKeyEnv: 'FIRECRAWL_API_KEY',
    fetchMaxBytes: 65536,
    fetchReturnMaxChars: DEFAULT_FETCH_RETURN_MAX_CHARS,
    fetchStoreMaxChars: DEFAULT_FETCH_STORE_MAX_CHARS,
    fetchCacheTtlMs: DEFAULT_FETCH_CACHE_TTL_MS,
    fetchFallback: DEFAULT_FETCH_FALLBACK,
    fetchTimeoutMs: 15000,
    fetchBlockedUrlPrefixes: ['file:', 'localhost', '127.0.0.1'],
  };
}

/** 创建默认的 Skills 目录与禁用列表配置。 */
export function createDefaultSkillsConfig(): SkillsConfig {
  return {
    extraPaths: [],
    disabledIds: [],
  };
}

/** 创建默认的自定义提示词模板目录与禁用列表配置。 */
export function createDefaultPromptsConfig(): PromptsConfig {
  return {
    extraPaths: [],
    disabledIds: [],
  };
}

/** 创建默认的 Extensions 目录与禁用列表配置。 */
export function createDefaultExtensionsConfig(): ExtensionsConfig {
  return {
    extraPaths: [],
    disabledIds: [],
  };
}
