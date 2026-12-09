/**
 * 语音 Live 候选委派的意图审核（Intent Review）类型定义。
 *
 * - 在将语音指令送入工作 Session 前，先由轻量审校步骤判断其真实意图（新任务、重跑、复用已有任务、闲聊、需澄清或停止），
 *   避免把口语附和（如“好的”“嗯”）或模糊指代误当成可执行任务。
 * - 定义独立文本补全输入 `ModelTextCompletionInput`，与正式 Session Run 隔离（不调用工具、不写入聊天记录）。
 */

/**
 * 意图审核器对一条候选语音委派的裁决结果。
 * 语音提供方发出的委派仅代表候选意图，绝不自动等同于可执行权限。
 * - `work` / `repeat`：确认为可执行工作或显式重跑，附带规范化后的简报 `brief`。
 * - `reuse`：命中已有委派结果，直接复用 `delegationId` 对应任务。
 * - `conversation`：纯对话/反应，不进入工作 Session。
 * - `clarify`：意图或指代不明确，应向用户反问澄清。
 * - `stop`：请求中止当前正在执行的工作。
 */
/** A provider delegation is a candidate, never proof of executable intent. */
export type LiveDelegationDecision =
  | { kind: 'work' | 'repeat'; brief: string }
  | { kind: 'reuse'; delegationId: string }
  | { kind: 'conversation' }
  | { kind: 'clarify' }
  | { kind: 'stop' };

/** 当前通话中已追踪的委派任务摘要，供审核器判断是否复用或去重。 */
export type LiveDelegationContext = {
  delegationId: string;
  brief: string;
  status: 'queued' | 'working' | 'completed' | 'incomplete';
  result?: string;
};

/** 绑定会话中的最近单轮对话摘录，用于消解口语中的代词与上下文指代。 */
export type LiveReviewSessionTurn = {
  role: 'user' | 'assistant';
  text: string;
};

/** 传给意图审核器的完整上下文输入。 */
export type LiveDelegationReviewInput = {
  sessionId: string;
  instruction: string;
  tasks: readonly LiveDelegationContext[];
  /** 绑定会话的有界最近对话摘录，帮助解析口语指代（如“把刚才那个改一下”）。 */
  /** Bounded excerpt of the bound session, for resolving spoken references. */
  recentTurns?: readonly LiveReviewSessionTurn[];
  signal: AbortSignal;
};

/** 语音委派意图审核器函数签名，由 Host 运行时注入具体模型实现。 */
export type LiveDelegationReviewer = (
  input: LiveDelegationReviewInput,
) => Promise<LiveDelegationDecision>;

/**
 * 独立的无副作用文本补全请求参数（用于意图审校等轻量判断）。
 * 与正式 Session prompt 完全隔离：不启用工具、不写入会话历史，也不产生 Run 记录。
 */
/** Separate completion, not a Session prompt: no tools, transcript or Run. */
export type ModelTextCompletionInput = {
  model: import('../host/host.js').ModelRef;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  signal: AbortSignal;
};
