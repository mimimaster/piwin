/**
 * 单轮对话的文件变更摘要、撤销/重做（undo/redo）可用性、操作日志与故障修复数据结构。
 * 快照落盘与封存由 Host 负责，本文件仅定义前后端传输的类型。
 */
/** Turn-change summary and availability contracts; storage and sealing live in the Host. */

/** 单轮变更记录的采集状态：`collecting` 采集中、`settling` 收尾中、`ready` 已封存、`incomplete` 采集不完整、`expired` 已过期清理。 */
export type TurnChangeCaptureState = 'collecting' | 'settling' | 'ready' | 'incomplete' | 'expired';
/** 变更集当前在工作区上的生效状态：`applied` 已应用、`undone` 已撤销、`unknown` 状态未知。 */
export type TurnChangeDisposition = 'applied' | 'undone' | 'unknown';
/** 变更操作方向：`undo` 撤销或 `redo` 重做。 */
export type TurnChangeDirection = 'undo' | 'redo';

/**
 * 阻止执行 undo/redo 的原因（如 `files-changed` 文件被后续修改、`staged-paths` Git 暂存区冲突、`workspace-busy` 工作区忙碌）。
 */
export type TurnChangeBlockReason =
  | 'unsupported-workspace'
  | 'capture-incomplete'
  | 'data-expired'
  | 'workspace-busy'
  | 'workspace-restoring'
  | 'stale-revision'
  | 'files-changed'
  /** An affected path has staged or unmerged entries in the Git index. */
  | 'staged-paths'
  /** The pre-operation backup could not be stored; nothing was written. */
  | 'backup-failed'
  | 'needs-repair'
  /** An affected path could not be read or written (EACCES / EPERM). */
  | 'permission-denied'
  | 'direction-unavailable'
  /** The turn is still running or its record is not sealed yet. */
  | 'capture-pending'
  /** The sealed turn changed no files. */
  | 'no-changes';

/** 已封存轮次无法自动撤销的具体原因（如 `command-overlap` 命令与文件工具改了同一文件、`storage-full` 撤销存储空间不足）。 */
/** Why a sealed version cannot be undone automatically. */
export type TurnChangeIncompleteReason =
  /** A command changed a file this turn also wrote through Host tools, and Host could not image it. */
  | 'command-overlap'
  /** A command ran but its effect on the workspace could not be audited. */
  | 'command-unaudited'
  /** A file's recorded writes do not chain (something else wrote between them). */
  | 'chain-broken'
  /** A Host write could not be recorded. */
  | 'capture-failed'
  /** Tool executions were still unsettled when sealing gave up waiting. */
  | 'capture-timeout'
  /** The undo store was over its size budget, so this turn's writes were not kept. */
  | 'storage-full';

/** 同一工作区里在本轮之后修改了同一文件的后续轮次，用于展示冲突来源。 */
/** A later turn in the same workspace that changed a path after this turn. */
export type TurnChangeLaterTurn = {
  changeSetId: string;
  sessionId: string;
  runIds: string[];
  /** 该后续轮次封存的时间（ISO 字符串，如 `2026-10-01T12:00:00Z`）；未知时为 null。 */
  /** When that turn's record was sealed; null when unknown. */
  endedAt: string | null;
};

/**
 * 单个冲突路径在本轮之后的修改来源。
 * `laterTurns` 为空表示来源未知（如外部编辑器、终端命令或其他工具），Host 不会猜测。
 */
/**
 * Who changed one blocked path after the turn. An empty `laterTurns` means
 * the source is unknown (an editor, a command, another tool) — never guessed.
 */
export type TurnChangePathConflict = {
  relativePath: string;
  laterTurns: TurnChangeLaterTurn[];
};

/** undo 或 redo 的可用性检查结果：允许执行（`allowed: true`），或拒绝并给出阻塞原因、受影响路径及冲突详情。 */
export type TurnChangeAvailability =
  | { allowed: true }
  | {
      allowed: false;
      reason: TurnChangeBlockReason;
      /** 触发阻塞的工作区相对路径列表（如有）。 */
      affectedPaths?: string[];
      /** 当原因为 `files-changed` 时，按受阻路径列出触碰过该文件的后续轮次。 */
      /** With `files-changed`: per blocked path, the later turns that touched it. */
      conflicts?: TurnChangePathConflict[];
    };

/** 单轮文件变更集的完整摘要，包含采集状态、改动文件与行数统计、undo/redo 可用性及排除/冲突路径。 */
export type TurnChangeSummary = {
  changeSetId: string;
  attemptId: string;
  sessionId: string;
  workspaceId: string;
  userMessageId: string | null;
  runIds: string[];
  /** 变更集的并发版本号，每次状态变化或执行 undo/redo 后递增，防旧请求覆盖。 */
  revision: number;
  captureState: TurnChangeCaptureState;
  disposition: TurnChangeDisposition;
  fileCount: number | null;
  additions: number | null;
  deletions: number | null;
  binaryFileCount: number;
  /** 是否完整记录了本轮所有写入；为 `false` 时不能自动撤销。 */
  coverageComplete: boolean;
  undo: TurnChangeAvailability;
  redo: TurnChangeAvailability;
  expiresAt: string | null;
  latestOperationId: string | null;
  /** 当 `coverageComplete` 为 `false` 时填写的具体原因（如 `command-overlap`、`capture-timeout`）。 */
  /** Set when `coverageComplete` is false. */
  incompleteReason?: TurnChangeIncompleteReason | null;
  /**
   * 由 Shell 命令改动但 Host 无法快照的工作区相对路径（如 `dist/bundle.js`）。
   * 撤销时会跳过这些文件；若本轮同时通过 Host 文件工具写过其中文件，则整轮标记为不完整（见 `overlappingPaths`）。
   */
  /**
   * Files a command changed that Host could not image (workspace-relative).
   * Undo leaves them alone; a file here that the turn also wrote makes the
   * turn incomplete (see `overlappingPaths`).
   */
  excludedPaths?: string[];
  /**
   * 当 `incompleteReason` 为 `command-overlap` 时，既被 Shell 命令改动又被本轮 Host 文件工具写入、
   * 导致无法安全还原的阻塞路径列表。
   */
  /**
   * With `incompleteReason: 'command-overlap'`: the files a command changed
   * that the turn also wrote through Host tools, and that could not be
   * chained — the ones that block undo.
   */
  overlappingPaths?: string[];
  /**
   * 当 `disposition` 为 `undone` 时，仅由命令新建且在本轮之后又被外部修改的文件路径；
   * 撤销时选择保留这些文件而不直接拒绝整次撤销。
   */
  /**
   * With `disposition: 'undone'`: files only commands created that changed
   * after the turn, so the undo left them in place instead of refusing.
   */
  leftInPlacePaths?: string[];
};

/** 变更集中的单个文件条目（包含相对路径、新增/修改/删除类型与行数统计）。 */
export type TurnChangeFileEntry = {
  fileId: string;
  relativePath: string;
  kind: 'added' | 'modified' | 'deleted';
  /** 新增行数；二进制文件（如图片）为 null。 */
  /** Null for binary content. */
  additions: number | null;
  deletions: number | null;
  binary: boolean;
};

/** 变更集文件列表的分页结果（`nextCursor` 为 null 表示已到末页）。 */
export type TurnChangeFilePage = {
  changeSetId: string;
  revision: number;
  files: TurnChangeFileEntry[];
  nextCursor: string | null;
};

/**
 * 单个文件 diff 的对比基准：
 * - `sealed`（默认）：本轮改前 → 改后的封存快照，不受磁盘当前内容影响；
 * - `current`：本轮改后结果 → 磁盘当前内容，仅用于查看冲突差异。
 */
/**
 * One file's change in a sealed version. `sealed` (default): before → after,
 * never the current file. `current`: the turn's result → the file on disk now,
 * only for looking at a conflict.
 */
export type TurnChangeDiffBase = 'sealed' | 'current';

/** 变更集中单个文件的 diff 详情，在 `TurnChangeFileEntry` 基础上补充 unified patch 与对比基准。 */
export type TurnChangeFileDiff = TurnChangeFileEntry & {
  changeSetId: string;
  revision: number;
  /** `patch` 使用的对比基准；省略时默认为 `sealed`。 */
  /** Which comparison `patch` holds; omitted means `sealed`. */
  against?: TurnChangeDiffBase;
  /** 仅在 `current` 基准下使用，为 `true` 表示该文件目前已从磁盘删除。 */
  /** With `current`: the file no longer exists on disk. */
  currentMissing?: boolean;
  /** unified diff 文本；二进制文件省略。 */
  /** Unified patch; omitted for binary content. */
  patch?: string;
};

/** 执行 undo/redo 预检（check）的返回结果，告知当前版本下该方向是否可执行。 */
export type TurnChangeCheck = {
  changeSetId: string;
  revision: number;
  direction: TurnChangeDirection;
  availability: TurnChangeAvailability;
};

/**
 * 单次 undo/redo 操作的状态流转：
 * `applying` 覆盖预检到最后一次写入校验；中途写入失败会自动回滚为 `rolled-back`，
 * 若回滚本身也失败则停在 `needs-repair`，等待修复命令将各文件还原。
 */
/**
 * Lifecycle of one undo/redo. `applying` covers pre-check through the last
 * verified write; a mid-write failure rolls back (`rolled-back`) or, when the
 * rollback itself cannot finish, stops at `needs-repair` until the repair
 * commands put every path back.
 */
export type TurnChangeOperationStatus =
  | 'applying'
  | 'succeeded'
  | 'rejected'
  | 'cancelled'
  | 'rolled-back'
  | 'needs-repair';

/** 工作区 undo/redo 操作历史中的单条记录（对应 `turn-changes/operations`）。 */
/** One entry in a workspace's undo/redo record (`turn-changes/operations`). */
export type TurnChangeOperationEntry = {
  operationId: string;
  changeSetId: string;
  sessionId: string;
  workspaceId: string;
  direction: TurnChangeDirection;
  status: TurnChangeOperationStatus;
  /** 本次操作针对的变更集版本号。 */
  /** Change-set revision the operation targeted. */
  revision: number;
  /** 本次操作覆盖的文件数（预检被拒时为该轮次的总文件数）。 */
  /** Files the operation covered (its turn's count when a pre-check rejected it). */
  fileCount: number;
  /** 创建时间（ISO 字符串）；早于时间戳字段引入前的历史记录为 null。 */
  /** Null for operations recorded before timestamps existed. */
  createdAt: string | null;
  updatedAt: string | null;
  /** 操作失败或被拒时的原因码（如 `files-changed`、`write-failed`）。 */
  /** Why it did not succeed, when known (`files-changed`, `write-failed`, …). */
  reason?: string;
  /** 是否已被同一变更集更新的操作取代；为 `true` 时该条记录已过时。 */
  /** The operation is no longer the change set's latest; its actions are stale. */
  superseded: boolean;
  /** 所属轮次的最新变更摘要，供 UI 判断是否显示“恢复改动”或已过期提示。 */
  /** Current state of the turn it belongs to, for 恢复改动 and expiry. */
  summary: TurnChangeSummary | null;
};

/** 工作区 undo/redo 操作历史的分页结果。 */
export type TurnChangeOperationPage = {
  workspaceId: string;
  operations: TurnChangeOperationEntry[];
  nextCursor: string | null;
};

/**
 * 卡在 `needs-repair` 状态的操作中，单个文件当前的磁盘状态：
 * - `restored`：已恢复为操作前的内容；
 * - `operation-content`：仍为本次操作写入的内容，可安全自动还原；
 * - `foreign`：已被外部改成其他内容，绝不自动覆盖。
 */
/**
 * Where one path of a stuck operation stands now: already back to its
 * pre-operation bytes, still holding what the operation wrote (safe to
 * restore), or something else (never overwritten automatically).
 */
export type TurnChangeRepairPathState = 'restored' | 'operation-content' | 'foreign';

/** 修复操作前的预览结果，列出各文件当前状态及用于防竞态的确认令牌 `confirmationToken`。 */
export type TurnChangeRepairPreview = {
  operationId: string;
  changeSetId: string;
  revision: number;
  status: TurnChangeOperationStatus;
  files: Array<{ relativePath: string; state: TurnChangeRepairPathState }>;
  /** 传给 `recovery-run` 的确认令牌；若预览后文件再次被改动，执行端会拒绝恢复。 */
  /** Pass to `recovery-run`; it refuses when the files moved since this preview. */
  confirmationToken: string;
};

/** 正在执行的 undo/redo 操作的实时文件写入进度（如已完成 3 / 总计 10 个文件）。 */
/** Files written so far by a running undo/redo. */
export type TurnChangeOperationProgress = { done: number; total: number };

/**
 * 某次操作前备份的导出结果：将备份副本写入 Host 机器上的新目录，不触碰原工作区。
 */
/**
 * A copy of one operation's pre-operation backup, written under a new
 * directory on the Host machine; the workspace is never touched.
 */
export type TurnChangeBackupExport = {
  operationId: string;
  /** 存放导出文件副本与 `manifest.json` 的新建目录绝对路径。 */
  /** The new directory that holds the copies and `manifest.json`. */
  destination: string;
  exportedPaths: string[];
};
