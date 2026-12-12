/**
 * In-transcript turn actions: edit/intervention, plan prompt/abort, and
 * message feedback. Host commands stay here so App only wires the thread.
 */
import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type {
  PlanDisplayPayload,
  PlanExecutionMode,
  RunInterventionRecord,
  SessionPlan,
} from '@piwin/contracts';
import type { ChatUiAction, ChatUiState } from '../conversation/chat-reducer';
import type { HostClient } from '../host/host-client';
import {
  isUnchangedCurrentTurnResend,
  type EditResendCarry,
} from '../conversation/conversation-branch';
import { pushError, type NotificationAction } from '../notifications/notification-queue';
import { hostFailureNotice, isStaleInterventionError } from '../host/host-problem-copy.js';
import { useDesktopLocale } from '../i18n/desktop-locale-context';
import type { PlanTrayAction } from '../plan/plan-todo-model.js';

export type UseWorkbenchTurnActionsArgs = {
  hostClient: HostClient;
  state: ChatUiState;
  sessionPlan: SessionPlan | null;
  sendPrompt: (text: string) => void | Promise<void>;
  dispatch: Dispatch<ChatUiAction>;
  dispatchNotification: Dispatch<NotificationAction>;
  setEditingMessageId: Dispatch<SetStateAction<string | null>>;
  branchResend: (
    messageId: string,
    text: string,
    options?: { confirm?: boolean; carry?: EditResendCarry },
  ) => void | Promise<void>;
  retryTurn: (userMessageId: string, options: { keepPrevious: boolean }) => void | Promise<void>;
};

/** Build the visible next-turn instruction emitted by a plan card. */
export function buildPlanExecutionPrompt(display: PlanDisplayPayload): string {
  return `请读取计划文件「${display.path}」（展示路径：${display.displayPath}），按已保存的执行方式继续计划，记录验证结果。`;
}

export function useWorkbenchTurnActions(args: UseWorkbenchTurnActionsArgs) {
  const {
    hostClient,
    state,
    sessionPlan,
    sendPrompt,
    dispatch,
    dispatchNotification,
    setEditingMessageId,
    branchResend,
    retryTurn,
  } = args;
  const { locale } = useDesktopLocale();

  const handleCancelMessageEdit = useCallback((): void => {
    setEditingMessageId(null);
  }, [setEditingMessageId]);

  const handleInterventionEdit = useCallback(
    async (messageId: string, text: string): Promise<void> => {
      const message = state.messages.find((candidate) => candidate.id === messageId);
      const delivery = message?.instructionDelivery;
      if (
        !state.activeSessionId ||
        delivery?.kind !== 'run-intervention' ||
        delivery.status !== 'pending' ||
        !delivery.targetRunId
      ) {
        dispatchNotification(pushError('这条调整已不能编辑，请重新发送。'));
        return;
      }
      const response = await hostClient.request({
        type: 'run/intervention-edit',
        sessionId: state.activeSessionId,
        runId: delivery.targetRunId,
        interventionId: delivery.instructionId,
        expectedRevision: delivery.revision,
        input: { text },
      });
      if (!response.success) {
        dispatchNotification(pushError(hostFailureNotice(response, locale)));
        // Host re-pushed the applied/ended record; the editor has nothing left
        // to revise, and resending from it would branch instead.
        if (isStaleInterventionError(response.error)) setEditingMessageId(null);
        return;
      }
      const responseData = response.data as { intervention?: RunInterventionRecord } | undefined;
      if (responseData?.intervention !== undefined) {
        dispatch({
          type: 'run/intervention-updated',
          intervention: responseData.intervention,
        });
      }
      setEditingMessageId(null);
    },
    [
      dispatch,
      dispatchNotification,
      hostClient,
      locale,
      setEditingMessageId,
      state.activeSessionId,
      state.messages,
    ],
  );

  const handleInterventionCancel = useCallback(
    async (messageId: string): Promise<void> => {
      const message = state.messages.find((candidate) => candidate.id === messageId);
      const delivery = message?.instructionDelivery;
      if (
        !state.activeSessionId ||
        delivery?.kind !== 'run-intervention' ||
        delivery.status !== 'pending' ||
        !delivery.targetRunId
      ) {
        return;
      }
      const response = await hostClient.request({
        type: 'run/intervention-cancel',
        sessionId: state.activeSessionId,
        runId: delivery.targetRunId,
        interventionId: delivery.instructionId,
        expectedRevision: delivery.revision,
      });
      if (!response.success) {
        dispatchNotification(pushError(hostFailureNotice(response, locale)));
        return;
      }
      const responseData = response.data as { intervention?: RunInterventionRecord } | undefined;
      if (responseData?.intervention !== undefined) {
        dispatch({
          type: 'run/intervention-updated',
          intervention: responseData.intervention,
        });
      }
    },
    [dispatch, dispatchNotification, hostClient, locale, state.activeSessionId, state.messages],
  );

  const handleEditAndResendMessage = useCallback(
    (messageId: string, text: string, carry?: EditResendCarry): void => {
      // A dropped attachment is a content change, so it must not take the
      // retry shortcut — retry re-sends the turn the Host already stored.
      if (isUnchangedCurrentTurnResend(state.messages, messageId, { text, ...carry })) {
        void retryTurn(messageId, { keepPrevious: false });
        return;
      }
      void branchResend(messageId, text, carry ? { carry } : {});
    },
    [branchResend, retryTurn, state.messages],
  );

  /** Transcript 开分支 button: same carry, explicit sibling branch. */
  const handleBranchResendMessage = useCallback(
    (messageId: string, text: string, carry?: EditResendCarry): void => {
      void branchResend(messageId, text, carry ? { carry } : {});
    },
    [branchResend],
  );

  const handleMessageFeedback = useCallback(
    (message: string, level: 'info' | 'success' | 'error'): void => {
      dispatchNotification({
        type: 'notify/push',
        notification: { level, message },
      });
    },
    [dispatchNotification],
  );

  const handlePlanExecute = useCallback(
    async (display: PlanDisplayPayload, mode: PlanExecutionMode): Promise<void> => {
      const activeSessionId = state.activeSessionId;
      if (!activeSessionId) return;
      if (display.plan.sessionId !== activeSessionId) {
        dispatchNotification(pushError('计划属于另一个会话，请切回原会话后再执行。'));
        return;
      }

      // Host validates the original card revision and saves the typed choice
      // in one mutation; the next normal turn reads that durable mode.
      const response = await hostClient.request({
        type: 'plan/select-mode',
        request: {
          sessionId: activeSessionId,
          planId: display.plan.id,
          expectedRevision: display.plan.revision,
          mode,
        },
      });
      if (!response.success) {
        dispatchNotification({
          type: 'notify/push',
          notification: { level: 'error', message: hostFailureNotice(response, locale) },
        });
        return;
      }
      await sendPrompt(buildPlanExecutionPrompt(display));
    },
    [dispatchNotification, hostClient, locale, sendPrompt, state.activeSessionId],
  );

  // `abort` stops a live Host execution; `complete`/`dismiss` close a plan the
  // agent left `executing` after its turn ended, which `plan/abort` rejects.
  const handlePlanAction = useCallback(async (action: PlanTrayAction): Promise<void> => {
    if (!state.activeSessionId || !sessionPlan) return;
    const response = await hostClient.request(
      action === 'abort'
        ? { type: 'plan/abort', sessionId: state.activeSessionId, planId: sessionPlan.id }
        : {
            type: 'plan/set-status',
            sessionId: state.activeSessionId,
            status: action === 'complete' ? 'done' : 'abandoned',
          },
    );
    if (!response.success) {
      dispatchNotification({
        type: 'notify/push',
        notification: { level: 'error', message: response.error },
      });
    }
  }, [hostClient, state.activeSessionId, sessionPlan, dispatchNotification]);

  return {
    handleCancelMessageEdit,
    handleInterventionEdit,
    handleInterventionCancel,
    handleEditAndResendMessage,
    handleBranchResendMessage,
    handleMessageFeedback,
    handlePlanExecute,
    handlePlanAction,
  };
}
