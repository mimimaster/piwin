/**
 * @module ipc-envelope
 * Host 下行消息封包定义。
 * 描述 Host 发往 Desktop/CLI/远程客户端的消息格式，包括命令响应、单条推送、
 * 带序号游标的批量推送帧（用于断线续传和按序消费），以及远程连接的初始快照帧。
 */

import type { HostProblem } from '../host/host-problem.js';
import type { HostPush } from './ipc-push.js';
import type { HostHydrationFrame, HostSnapshotFrame } from '../remote/remote-protocol.js';

/**
 * Host 对客户端命令的统一响应格式（Host → UI / 外部客户端）。
 * 成功时通过 `data` 返回结果；失败时必含可读的 `error` 文案，并可附带结构化 `problem` 供程序判断。
 *
 * Host → UI / external client (responses + push)
 */
export type HostResponse =
  | { id?: string; type: 'response'; command: string; success: true; data?: unknown }
  | {
      id?: string;
      type: 'response';
      command: string;
      success: false;
      /**
       * 面向用户的失败说明文本；失败响应必传。
       * Human-readable failure text; always present for failed responses.
       */
      error: string;
      /**
       * 可选结构化错误对象（含错误码与上下文，如版本冲突、会话繁忙），供前端分支处理但不替代 `error`。
       * Optional structured problem; does not replace `error`.
       */
      problem?: HostProblem;
    };

/**
 * 批量推送帧中的单条有序推送记录。
 * One canonical sequenced push inside a cursor batch.
 */
export type HostSequencedPush = {
  /** Host 全局递增序号（如 101、102），用于按序消费和断线补发。 */
  seq: number;
  /** 事件唯一 ID，用于客户端去重。 */
  eventId: string;
  /** 实际推送内容。 */
  push: HostPush;
};

/**
 * 本地与远程 Host 共用的批量推送帧。
 * 用 `afterSeq` 到 `throughSeq` 标明本批覆盖的序号区间，确保客户端按顺序推进进度。
 *
 * Additive bounded batch framing for local and remote Host transports.
 */
export type HostPushBatchFrame = {
  type: 'push/batch';
  /** 当前 Host 实例 ID；变化说明 Host 重启过，客户端需重新拉取快照。 */
  hostInstanceId: string;
  /**
   * 接收端在应用本帧前应已消费到的序号游标。
   * Cursor the receiver must hold before applying this frame.
   */
  afterSeq: number;
  /**
   * 本次为该客户端扫描到的最大序号。
   * Highest canonical sequence examined for this client.
   */
  throughSeq: number;
  /**
   * 落在 `(afterSeq, throughSeq]` 区间内的有序推送列表。
   * Ordered subset in (afterSeq, throughSeq].
   */
  items: HostSequencedPush[];
};

/**
 * Host 发往客户端的所有消息类型合集。
 * 包括命令响应、单条实时推送、批量推送帧，以及远程连接启动时的初始数据/快照帧。
 */
export type HostServerMessage =
  | HostResponse
  | HostPush
  | HostPushBatchFrame
  | HostHydrationFrame
  | HostSnapshotFrame;
