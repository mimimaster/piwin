/**
 * 权限规则引擎与运行模式定义（ADR 0019 / ADR 0024）。
 *
 * - 定义权限审批模式、输入框预设（`ask` / `auto` / `yolo`）、审批范围、沙箱档位与规则集结构，供 Host 权限引擎与桌面端/CLI 共享。
 * - 严格区分规则配置侧（{@link PermissionRuleTarget}，存放通配模式，如 `src/**`）与运行时检查侧
 *   （{@link PermissionSubject}，存放具体命令、路径或主机名，如 `git push`），避免把通配模式当成真实值。
 * - 定义 Agent 协作模式（`agent` / `goal`）的默认规则文本及提示词前置拼接函数。
 */
/**
 * Permission rule engine contracts (ADR 0019).
 *
 * Two sides of a rule are kept distinct:
 * - {@link PermissionRuleTarget} is the **pattern** side authored in
 *   `permissions.json` (globs / command patterns).
 * - {@link PermissionSubject} is the **runtime value** being evaluated
 *   (concrete command, path, host). Never reuse a target's glob field as a
 *   concrete subject value.
 */

/**
 * 内部权限审批模式。
 * - `auto`：按规则引擎自动判定并在需要时询问；
 * - `ask-all`：绝大多数工具调用均需人工审批；
 * - `bypass`：绕过常规审批但仍受安全熔断约束；
 * - `unrestricted`：显式声明的完全放行模式，不应用权限规则或审批弹窗。
 */
/** `unrestricted` is explicit true YOLO: no tool permission rules or prompts. */
export type PermissionMode = 'auto' | 'ask-all' | 'bypass' | 'unrestricted';

/**
 * 面向用户的运行模式预设（输入框主权限开关，如 `ask` / `auto` / `yolo`），通过 {@link resolvePreset} 映射为内部审批模式与沙箱档位。
 */
/**
 * User-facing Run Mode (ADR 0024). The primary permission knob in the composer.
 * Maps to an internal {@link PermissionMode} + sandbox profile via
 * {@link resolvePreset}.
 *
 * - `ask`  — ask almost everything (sandboxed)
 * - `auto` — low friction inside sandbox; ask to leave
 * - `yolo` — no sandbox, no prompts except circuit breakers
 */
export type PermissionPreset = 'ask' | 'auto' | 'yolo';

/** 新建会话的默认运行模式预设（与 Pi 原生默认的 `yolo` 保持一致）。 */
/** Default Run Mode for newly created sessions. Pi's native default is YOLO. */
export const DEFAULT_PERMISSION_PRESET: PermissionPreset = 'yolo';

/**
 * 权限审批弹窗的生效范围：`once`（仅本次操作）、`session`（当前会话内存有效）、`project`（写入项目配置长期生效）。
 */
/**
 * Approval scope for a permission prompt (ADR 0024 §4).
 *
 * - `once`    — this action only
 * - `session` — in-memory for this session only (new)
 * - `project` — persisted to `~/.piwin/projects.json`
 */
export type ApprovalScope = 'once' | 'session' | 'project';

/**
 * 沙箱能力档位名称：`read-only`（只读）、`workspace`（工作区内受限）、`none`（无沙箱，对应完全宿主权限）。
 */
/**
 * Sandbox profile name (ADR 0024 §5). Phase 1 defines the names; Phase 2
 * implements OS enforcement. `none` = full host (yolo).
 */
export type SandboxProfileName = 'read-only' | 'workspace' | 'none';

/**
 * Agent 协作模式标识：`agent`（日常交付）或 `goal`（自主目标迭代闭环），用于提示词准备与每轮规则前置拼接。
 */
/**
 * Agent collaboration mode for Desktop / host prompt preparation.
 *
 * Composer currently exposes `agent` and `goal`. `plan` and `ask` remain in
 * this union for Host / transcript compatibility; they are not Desktop
 * entries (no + menu item, no slash catalog row).
 *
 * Used by {@link resolvePreset} (legacy Plan/Ask floor) and
 * {@link mergeAgentModeIntoPrompt}.
 */
export type AgentModeId = 'agent' | 'goal';

const DEFAULT_AGENT_MODE_RULES = [
  "- **Pragmatic Delivery**: Satisfy the user's stated goal with the minimal correct change; produce clear evidence of what was verified.",
  '- **Resolve Ambiguity**: If success criteria, stack choices, or architecture constraints are ambiguous, state the concrete options and ask.',
  '- **Defensive Boundary**: Do not expand scope, invent unrequested features, or push through blockers; surface conflicts immediately.',
  '- **Empirical Verification**: Never claim done, fixed, or passing without running checks/tests in this environment.',
  '- **Permission & Safety**: Host enforces permissions; adhere strictly to tool denials rather than restating policy.',
  '- **Evidence-First**: Favor concrete outcomes and test evidence over verbose process narration.',
] as const;

/**
 * 生成级默认 Agent 系统规则提示词，与每轮前置拼接配合使用，防止长对话遗忘核心约束（如必须实测后再宣称完成）。
 */
/**
 * Generation-scoped default Agent contract. Agent mode also restates these
 * rules each user turn via {@link AGENT_MODE_SYSTEM_PREAMBLES} so models that
 * drop long-lived system constraints still see them next to the latest user text.
 */
export const DEFAULT_AGENT_MODE_SYSTEM_PROMPT = [
  '[piwin-prompt-meta kind="mode:agent-default" version="6" applies="generation"]',
  '<agent_contract>',
  '## Operating Contract',
  ...DEFAULT_AGENT_MODE_RULES,
  '</agent_contract>',
].join('\n');

/**
 * 按协作模式（`agent` / `goal`）索引的每轮提示词前置规则；仅由 Host 发送给模型，会话记录与标题生成仍保留原始用户输入。
 */
/**
 * Operating contracts injected ahead of model-facing user text for each
 * agent collaboration mode. Host-only: transcript / session naming must keep
 * the raw user body, never this preamble.
 */
export const AGENT_MODE_SYSTEM_PREAMBLES: Readonly<Record<AgentModeId, string>> = {
  agent: [
    '[piwin-prompt-meta kind="mode:agent" version="5" applies="every-turn"]',
    'Operating contract for this turn:',
    ...DEFAULT_AGENT_MODE_RULES,
  ].join('\n'),
  goal: [
    '[piwin-prompt-meta kind="mode:goal" version="2" applies="goal-mode"]',
    'You are in Goal Mode (Autonomous Goal Execution Loop).',
    '- **Goal**: Fully achieve the stated objective and acceptance criteria autonomously through iterative execution.',
    '- **Loop**: Explore, modify files, run tests, and self-correct until all criteria are met.',
    '- **Completion**: When fully achieved and verified by build/test evidence, invoke `goal_complete` (or report delivery evidence).',
    '- **Blockers**: If blocked by an insurmountable issue or requiring an essential human decision, invoke `goal_blocked` immediately.',
    '- **No False Claims**: Empirical verification is strictly required before marking complete.',
  ].join('\n'),
};

/** 将可选的协作模式 ID 规范化：仅 `'goal'` 保持不变，其余空值或未知值统一回退为 `'agent'`。 */
/** Normalize optional mode id; unknown / empty → agent. */
export function normalizeAgentModeId(modeId: string | undefined | null): AgentModeId {
  if (modeId === 'goal') {
    return 'goal';
  }
  return 'agent';
}

/**
 * 将对应协作模式的运行规则前置拼接到发送给模型的用户文本之前，支持通过 `overrides` 覆盖默认规则文本。
 * 即使 `userFacingText` 为空也保留 `[piwin-mode:...]` 头部标记，且不改动调用方保存的原始用户消息。
 */
/**
 * Inject agent-mode operating contract ahead of model-facing user text.
 * Mirrors orchestration-scheme injection: transcript keeps the original body.
 */
export function mergeAgentModeIntoPrompt(
  modeId: AgentModeId | undefined,
  userFacingText: string,
  overrides?: { agent?: string; goal?: string },
): string {
  const mode = normalizeAgentModeId(modeId);
  const body = userFacingText.trim();
  const custom = mode === 'goal' ? overrides?.goal?.trim() : overrides?.agent?.trim();
  const preamble = custom && custom.length > 0 ? custom : AGENT_MODE_SYSTEM_PREAMBLES[mode];
  if (!preamble) {
    return body;
  }
  if (!body) {
    return `[piwin-mode:${mode}]\n${preamble}\n\n---\n`;
  }
  return `[piwin-mode:${mode}]\n${preamble}\n\n---\nUser:\n${body}`;
}

/** 权限规则的匹配目标（配置在 `permissions.json` 中的命令、路径或主机通配模式，如 `pathGlob: "src/**"`）。 */
/** Pattern side of a rule. */
export type PermissionRuleTarget =
  | { kind: 'bash'; pattern: string }
  | { kind: 'file-write'; pathGlob: string }
  | { kind: 'web-fetch'; hostGlob: string }
  | { kind: 'web-search' }
  | { kind: 'git'; pattern: string }
  | { kind: 'process' }
  | { kind: 'notes-mutate' };

/** 权限引擎运行时实际待检查的具体操作对象（如具体路径、具体命令），不可把规则侧的 glob 字段拿来充当具体值。 */
/** Runtime value being evaluated (never reuse pathGlob for a concrete path). */
export type PermissionSubject =
  | { kind: 'bash'; command: string }
  | { kind: 'file-write'; path: string }
  /** A single browser upload may read and transmit several Host files. */
  | { kind: 'file-paths'; paths: readonly string[] }
  | { kind: 'web-fetch'; host: string }
  | { kind: 'web-search' }
  | { kind: 'git'; command: string }
  /** `cwd` (canonical) is set for a Job start; it is checked against the workspace boundary. */
  | { kind: 'process'; cwd?: string }
  | { kind: 'notes-mutate' }
  /** Host-local fallback subject for side-effect tools without a rule target. */
  | { kind: 'tool'; action: string };

/** 单条权限规则，包含匹配目标、裁决动作（`allow` / `ask` / `deny`）与人类可读原因。 */
export type PermissionRule = {
  target: PermissionRuleTarget;
  decision: 'allow' | 'ask' | 'deny';
  reason: string;
};

/** 按决策分组的权限规则集；引擎匹配优先级固定为 `deny -> ask -> allow`。 */
export type PermissionRuleSet = {
  deny: PermissionRule[];
  ask: PermissionRule[];
  allow: PermissionRule[];
};

/** `permissions.json` 配置文件的磁盘存储格式（v1）。 */
/** On-disk shape for permissions.json files. */
export type PermissionRulesFile = {
  version: 1;
  deny?: PermissionRule[];
  ask?: PermissionRule[];
  allow?: PermissionRule[];
};

/** 权限配置对象，同时兼容旧版 `mode` 与新版面向用户的 `preset` 字段。 */
export type PermissionConfig = {
  mode: PermissionMode;
  /**
   * User-facing Run Mode preset (ADR 0024). Preferred over `mode` for new
   * config. When set, `mode` is derived via {@link resolvePreset}, except
   * `yolo` + `unrestricted` preserves the explicit true-YOLO opt-in. When
   * absent, `mode` is used directly (backward compat with ADR 0019).
   */
  preset?: PermissionPreset;
};

/** 创建默认权限配置（`mode: 'bypass'`，`preset: 'yolo'`，与 Pi 默认行为一致）。 */
export function createDefaultPermissionConfig(): PermissionConfig {
  return { mode: 'bypass', preset: DEFAULT_PERMISSION_PRESET };
}

/**
 * 为已存在但格式损坏的权限配置提供保守回退值（`auto`），防止配置出错时意外放宽权限。
 */
/**
 * Conservative fallback for a present but malformed permissions block.
 * Missing configuration uses Pi-compatible YOLO; invalid configuration must
 * not silently increase privileges.
 */
export function createSafeFallbackPermissionConfig(): PermissionConfig {
  return { mode: 'auto', preset: 'auto' };
}

/**
 * 运行模式预设的解析结果，包含内部审批模式（`mode`）、沙箱档位（`sandbox`）以及是否被降级的原因说明。
 */
/**
 * Result of resolving a Run Mode preset into the internal approval axis
 * (PermissionMode) and capability axis (SandboxProfileName).
 */
export type ResolvedPreset = {
  mode: PermissionMode;
  sandbox: SandboxProfileName;
  /**
   * True when the preset was narrowed by Agent mode (Plan/Ask read-only floor)
   * or by project trust (yolo refused for untrusted). UI uses this to warn.
   */
  downgraded?: boolean;
  reason?: string;
};

/**
 * 纯函数：将运行模式预设（如 `ask` / `auto` / `yolo`）映射为内部审批模式与沙箱档位；不做 I/O，未信任项目的 yolo 拦截由 Host 另行执行。
 */
/**
 * Map a user-facing Run Mode preset + Agent mode into the internal approval
 * mode + sandbox profile (ADR 0024 §3, §6).
 *
 * Pure function — no IO. The bypass guard (untrusted project refuses yolo) is
 * applied separately by the host because it requires project trust state.
 */
export function resolvePreset(
  preset: PermissionPreset,
  _agentMode: AgentModeId = 'agent',
): ResolvedPreset {
  switch (preset) {
    case 'ask':
      return { mode: 'ask-all', sandbox: 'workspace' };
    case 'auto':
      return { mode: 'auto', sandbox: 'workspace' };
    case 'yolo':
      return { mode: 'bypass', sandbox: 'none' };
  }
}

/**
 * 将旧版内部 {@link PermissionMode} 转换为对应的 {@link PermissionPreset}（用于兼容旧配置与 CLI 参数）。
 */
/**
 * Convert a legacy {@link PermissionMode} to a {@link PermissionPreset} for
 * backward compatibility (ADR 0019 config files, CLI flags).
 */
export function modeToPreset(mode: PermissionMode): PermissionPreset {
  switch (mode) {
    case 'auto':
      return 'auto';
    case 'ask-all':
      return 'ask';
    case 'bypass':
    case 'unrestricted':
      return 'yolo';
  }
}

/** 从权限配置中解析有效预设：优先 `preset`，其次由 `mode` 推导，缺省回退到 {@link DEFAULT_PERMISSION_PRESET}。 */
/** Same fallback Host uses when `permissions.preset` is omitted. */
export function resolvePermissionPreset(
  permissions: PermissionConfig | null | undefined,
): PermissionPreset {
  const preset = permissions?.preset;
  if (preset === 'ask' || preset === 'auto' || preset === 'yolo') {
    return preset;
  }
  const mode = permissions?.mode;
  if (mode === 'auto' || mode === 'ask-all' || mode === 'bypass' || mode === 'unrestricted') {
    return modeToPreset(mode);
  }
  return DEFAULT_PERMISSION_PRESET;
}

/**
 * 解析单次 prompt 请求携带的会话级权限覆盖模式；当 `permissionPreset` 未指定时返回 `undefined` 表示清除覆盖并沿用全局配置。
 */
/**
 * Session-scoped approval mode for one prompt (ADR 0024 composer pill).
 *
 * Composer Run Mode is session-level and must reach Host even when
 * `config.permissions` is still YOLO. Plan/Ask agent modes still raise the
 * floor through {@link resolvePreset}. `undefined` means: clear the session
 * override and fall back to CLI / config.
 */
export function resolvePromptPermissionMode(input: {
  permissionPreset?: PermissionPreset;
  agentMode?: AgentModeId;
  configPreset: PermissionPreset;
}): PermissionMode | undefined {
  if (input.permissionPreset === undefined) {
    return undefined;
  }
  const agentMode = normalizeAgentModeId(input.agentMode);
  const preset = input.permissionPreset ?? input.configPreset;
  return resolvePreset(preset, agentMode).mode;
}

/** 创建空的权限规则集合（`deny`、`ask`、`allow` 均为空数组）。 */
export function createEmptyRuleSet(): PermissionRuleSet {
  return { deny: [], ask: [], allow: [] };
}

/** 按分类合并多个权限规则集并保留各自顺序；最终判定优先级仍由权限引擎按 `deny -> ask -> allow` 执行。 */
export function mergeRuleSets(...sets: PermissionRuleSet[]): PermissionRuleSet {
  // Concatenate per bucket. Evaluation order (deny -> ask -> allow) is the engine.
  return {
    deny: sets.flatMap((s) => s.deny),
    ask: sets.flatMap((s) => s.ask),
    allow: sets.flatMap((s) => s.allow),
  };
}
