/**
 * 运行中指令干预（Run Intervention）的数据结构与限额常量。
 * 当某个 Run 正在执行时，用户可追加临时指令（如“先停下别改测试，只改实现”）；
 * 每条指令与具体的 `runId` 和 `runtimeGenerationId` 强绑定，确保不会误投到其他回合或重启后的新实例。
 */
import type { PromptAttachment } from '../browser/browser.js';
import type { PromptContextRef } from '../session/side-chat.js';

/**
 * 用户针对某一个活跃 Run 提交的干预内容（正文 + 可选附件与上下文引用）。
 * User-authored input accepted for one exact active Run.
 */
export type UserInstructionPayload = {
  /** 干预指令正文。 */
  text: string;
  /** 可选附带的附件列表。 */
  attachments?: PromptAttachment[];
  /** 可选附带的上下文引用列表。 */
  contextRefs?: PromptContextRef[];
};

/**
 * 干预指令状态：`pending`/`applying` 表示待注入或注入中，其余均为已结束状态（`uncertain` 表示无法确认是否已注入）。
 */
export type RunInterventionStatus =
  'pending' | 'applying' | 'applied' | 'cancelled' | 'expired' | 'failed' | 'uncertain';

/** 干预指令未成功应用时的原因码（如 `run-ended` 回合已结束、`generation-replaced` 运行时已重启、`worker-crash` 进程崩溃）。 */
export type RunInterventionTerminalReason =
  | 'run-ended'
  | 'run-pausing'
  | 'run-cancelling'
  | 'generation-replaced'
  | 'worker-crash'
  | 'backend-rejected'
  | 'preparation-failed'
  | 'application-outcome-unknown';

/**
 * Host 持久化的单条干预指令记录，严格绑定到指定 Run。
 * Durable Host-owned projection of an instruction addressed to one Run.
 */
export type RunInterventionRecord = {
  /** 干预指令唯一标识。 */
  interventionId: string;
  /** 递增的状态版本号，用于并发更新与断线补发校验。 */
  revision: number;
  sessionId: string;
  runId: string;
  /** 目标运行时实例版本 ID，防止 Host/worker 重启后误注入到新实例。 */
  runtimeGenerationId: string;
  /** 同一 Run 内干预指令的提交顺序号。 */
  sequence: number;
  /** 与该干预关联的用户消息 ID。 */
  userMessageId: string;
  status: RunInterventionStatus;
  input: UserInstructionPayload;
  submittedAt: string;
  updatedAt: string;
  /** 干预成功注入模型请求的时间（ISO 字符串）。 */
  appliedAt?: string;
  /** 干预被实际应用时对应的模型请求序号。 */
  appliedRequestOrdinal?: number;
  /** 进入非 `applied` 终态时的终止原因。 */
  terminalReason?: RunInterventionTerminalReason;
};

/**
 * 交给底层后端暂存的干预数据；`text` 已经是预处理后的字面文本，Pi 不得再次做模板展开。
 * Backend staging input. Prepared text is literal and must not be expanded by Pi.
 */
export type BackendRunIntervention = {
  interventionId: string;
  revision: number;
  sessionId: string;
  runId: string;
  runtimeGenerationId: string;
  sequence: number;
  text: string;
  /**
   * Host 在装配阶段加载的原生视觉图像分片。图像字节不写入持久化干预记录，
   * 仅在暂存队列中为本次确切 Run 短期持有。
   * Native vision parts loaded by Host at arm time. Image bytes stay off the
   * durable intervention record; the staging queue holds them only for the
   * exact Run they were armed for.
   */
  images?: Array<{ dataBase64: string; mimeType: string }>;
};

/**
 * 后端上报干预状态的内部通道（`claim` / `applied` / `expired` / `failed`）；仅用于 Host 与后端协同，不转为 `AgentEvent`。
 * Sibling backend lifecycle channel; never projected as an AgentEvent.
 */
export type BackendRunInterventionEvent =
  | {
      type: 'claim';
      interventionId: string;
      revision: number;
      runId: string;
      runtimeGenerationId: string;
    }
  | {
      type: 'applied';
      interventionId: string;
      revision: number;
      runId: string;
      runtimeGenerationId: string;
    }
  | {
      type: 'expired' | 'failed';
      interventionId: string;
      revision: number;
      runId: string;
      runtimeGenerationId: string;
      reason: string;
    };

/**
 * `claim` 事件监听器的确认结果：监听器必须在注入前完成持久化接收并返回 `accepted: true`。
 * A claim listener must durably accept the transition before injection.
 */
export type BackendRunInterventionEventResult = { accepted: boolean };

/** 单个活跃 Run 最多允许同时排队的干预条数（10 条）。 */
export const RUN_INTERVENTION_MAX_PENDING_PER_RUN = 10;
/** 单条干预指令文本的最大字节数（64 KiB）。 */
export const RUN_INTERVENTION_MAX_TEXT_BYTES = 64 * 1024;
/** 单个活跃 Run 下全部排队干预指令的总字节上限（256 KiB）。 */
export const RUN_INTERVENTION_MAX_PENDING_BYTES_PER_RUN = 256 * 1024;

/** 判断干预指令是否已进入不可逆终态（`applied`、`cancelled`、`expired`、`failed` 或 `uncertain`）。 */
export function isRunInterventionTerminal(status: RunInterventionStatus): boolean {
  return (
    status === 'applied' ||
    status === 'cancelled' ||
    status === 'expired' ||
    status === 'failed' ||
    status === 'uncertain'
  );
}
