/**
 * Goal 模式（`/goal`）的卡片展示数据结构与解析器。
 * 内置扩展 `@narumitw/pi-goal` 的工具调用（如 `goal_complete`、`goal_blocked`、`goal_wait`）会返回结构化 `details`；
 * 为避免桌面端直接读取 Pi 原生工具细节，Host 会将其统一提取到 `ToolPresentation.goal`（与 `flashcard`、`health` 路径一致）。
 *
 * Goal mode display contract.
 *
 * The bundled goal extension (`@narumitw/pi-goal`) returns structured `details`
 * from `goal_complete` / `goal_blocked` / `goal_wait`. Desktop must never read
 * Pi-native tool details, so the Host lifts them onto
 * `ToolPresentation.goal` — the same route `flashcard` and `health` take.
 */

/**
 * 内置 Goal 扩展的工具名列表（`goal_complete`、`goal_blocked`、`goal_wait`）。
 * Tool names owned by the bundled goal extension.
 */
export const GOAL_TOOL_NAMES = ['goal_complete', 'goal_blocked', 'goal_wait'] as const;

/** Goal 扩展工具名称联合类型。 */
export type GoalToolName = (typeof GOAL_TOOL_NAMES)[number];

const GOAL_TOOL_NAME_SET: ReadonlySet<string> = new Set(GOAL_TOOL_NAMES);

/** 判断给定值是否为已登记的 Goal 扩展工具名（如 `goal_complete`）。 */
export function isGoalToolName(value: unknown): value is GoalToolName {
  return typeof value === 'string' && GOAL_TOOL_NAME_SET.has(value);
}

/**
 * 单条 Goal 状态展示数据；`phase` 对应扩展的 `details.status`（完成、阻塞或已等待），前端无需关心具体工具名。
 * 注意：`waited` 仅在等待结束后发出；等待进行中的状态由 UI 根据运行中的 `goal_wait` 工具直接显示。
 *
 * A single goal signal. `phase` mirrors the extension's `details.status`, so a
 * reader never has to know which tool produced it.
 *
 * `waited` is emitted when the wait *finishes*; a wait still in flight is a
 * running `goal_wait` tool call, which the UI derives from tool status rather
 * than from this payload.
 */
export type GoalDisplayPayload =
  | {
      phase: 'completed';
      summary: string;
      /** 模型提供的验证证据（如测试、lint 或构建输出）。Evidence the model offered: test/lint/build output. */
      verification?: string;
      /** 模型新建、修改或建议用户查阅的产物路径列表。Paths the model created, changed, or wants the user to read. */
      artifacts?: string[];
    }
  | {
      phase: 'blocked';
      reason: string;
      /** 模型需要用户采取的解除阻塞动作说明。What the model needs from the user to make progress. */
      unblockAction?: string;
    }
  | {
      phase: 'waited';
      reason: string;
      durationSeconds?: number;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readPaths(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const paths = value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  return paths.length > 0 ? paths : undefined;
}

function readSeconds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

/**
 * 将 Goal 工具的 `details`（对象或 JSON 字符串）解析为 `GoalDisplayPayload`。
 * 严格校验 `status` 与必填非空文本，非 Goal 信号返回 `null`，避免普通工具误渲染成 Goal 卡片。
 *
 * Parse a goal tool's `details` into a display payload.
 *
 * Returns null for anything that is not a recognised goal signal, so a
 * non-goal tool that happens to carry a `status` field can never grow a goal
 * card. Accepts a JSON string for parity with `parseFlashcardDisplayPayload`.
 */
export function parseGoalDisplayPayload(value: unknown): GoalDisplayPayload | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      return parseGoalDisplayPayload(JSON.parse(trimmed) as unknown);
    } catch {
      return null;
    }
  }
  if (!isRecord(value)) return null;

  switch (value.status) {
    case 'completed': {
      const summary = readText(value.summary);
      if (!summary) return null;
      const verification = readText(value.verification);
      const artifacts = readPaths(value.artifacts);
      return {
        phase: 'completed',
        summary,
        ...(verification !== undefined ? { verification } : {}),
        ...(artifacts !== undefined ? { artifacts } : {}),
      };
    }
    case 'blocked': {
      const reason = readText(value.reason);
      if (!reason) return null;
      const unblockAction = readText(value.unblockAction);
      return {
        phase: 'blocked',
        reason,
        ...(unblockAction !== undefined ? { unblockAction } : {}),
      };
    }
    case 'waited': {
      const reason = readText(value.reason);
      if (!reason) return null;
      const durationSeconds = readSeconds(value.durationSeconds);
      return {
        phase: 'waited',
        reason,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      };
    }
    default:
      return null;
  }
}