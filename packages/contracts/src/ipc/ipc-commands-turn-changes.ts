/**
 * 单轮代码变更集（Turn Change）的查询、撤销/重做与备份恢复 IPC 命令定义（如 `turn-changes/diff`、`turn-changes/undo`）。
 */
import type { TurnChangeDiffBase, TurnChangeDirection } from '../session/turn-change.js';

/** 单轮文件变更相关的 Host 命令集合，覆盖变更查询、diff 预览、冲突检查、撤销/重做与备份导出。 */
export type HostTurnChangeCommand =
  | { id?: string; type: 'turn-changes/get'; changeSetId: string }
  | { id?: string; type: 'turn-changes/list-by-runs'; sessionId: string; runIds: string[] }
  | {
      id?: string;
      type: 'turn-changes/files';
      changeSetId: string;
      revision: number;
      cursor?: string;
      limit?: number;
    }
  | {
      id?: string;
      type: 'turn-changes/diff';
      changeSetId: string;
      revision: number;
      fileId: string;
      /** Default `sealed`. `current` compares the turn's result with the file on disk. */
      against?: TurnChangeDiffBase;
    }
  | {
      id?: string;
      type: 'turn-changes/check';
      changeSetId: string;
      revision: number;
      direction: TurnChangeDirection;
    }
  | { id?: string; type: 'turn-changes/undo'; changeSetId: string; expectedRevision: number }
  | { id?: string; type: 'turn-changes/redo'; changeSetId: string; expectedRevision: number }
  | { id?: string; type: 'turn-changes/operation'; operationId: string }
  | {
      id?: string;
      type: 'turn-changes/operations';
      /** One of workspaceId or projectPath (the Host resolves a path to its workspace). */
      workspaceId?: string;
      projectPath?: string;
      cursor?: string;
      limit?: number;
    }
  | { id?: string; type: 'turn-changes/cancel'; operationId: string }
  | {
      id?: string;
      type: 'turn-changes/recovery-preview';
      operationId: string;
      expectedRevision: number;
    }
  | {
      id?: string;
      type: 'turn-changes/recovery-run';
      operationId: string;
      expectedRevision: number;
      confirmationToken: string;
    }
  | {
      id?: string;
      type: 'turn-changes/recovery-verify';
      operationId: string;
      expectedRevision: number;
    }
  | {
      id?: string;
      type: 'turn-changes/export-backup';
      operationId: string;
      /** Absolute, existing directory on the Host machine, outside the workspace. */
      destination: string;
    };
