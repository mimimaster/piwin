/**
 * Desired session composer profile: writes index record.model / thinkingLevel /
 * orchestrationSchemeId / delegationDisabled and pushes session/index-updated. Does not apply runtime, sessionModels, or compact.
 */
import type {
  HostCommand,
  HostPush,
  HostResponse,
  ModelRef,
  PiwinConfig,
  SessionIndexRecord,
} from '@piwin/contracts';
import {
  isValidOrchestrationSchemeId,
  isValidSystemPromptPresetId,
  modelSupportsCapability,
  ORCHESTRATION_SCHEME_OFF_ID,
  parseFusionExecutorSelection,
  SYSTEM_PROMPT_BUILTIN_ID,
  SYSTEM_PROMPT_INHERIT_ID,
} from '@piwin/contracts';
import { getSessionRecord } from '@piwin/session';
import { fail, ok } from '../response-helpers.js';
import { sessionIndexUpdatedPush } from '../session-index-push.js';
import { indexRecordToSummary } from '../session-summary-map.js';
import { getPiwinRoot, getPiwinSessionIndexPath } from '../paths.js';
import { findEnabledModel } from '../provider-helpers.js';
import { persistSessionComposerProfile } from './prompt-preparation.js';
import {
  isEmptySessionComposerProfile,
  type SessionComposerProfile,
} from './session-composer-model.js';

export type SessionComposerProfileCommandContext = {
  piwinRoot?: string;
  push: (message: HostPush) => void;
  loadConfig: () => Promise<PiwinConfig>;
};

function sameModel(left: ModelRef | undefined, right: ModelRef | undefined): boolean {
  if (!left && !right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.protocol === right.protocol &&
    left.providerId === right.providerId &&
    left.modelId === right.modelId
  );
}

function composerProfileUnchanged(
  before: SessionIndexRecord,
  after: SessionIndexRecord,
): boolean {
  return (
    sameModel(before.model, after.model) &&
    before.thinkingLevel === after.thinkingLevel &&
    before.orchestrationSchemeId === after.orchestrationSchemeId &&
    before.delegationDisabled === after.delegationDisabled &&
    before.systemPromptPresetId === after.systemPromptPresetId
  );
}

export async function handleSessionComposerProfileCommand(
  command: HostCommand,
  requestId: string | undefined,
  context: SessionComposerProfileCommandContext,
): Promise<HostResponse | null> {
  if (command.type !== 'session/set-composer-profile') {
    return null;
  }

  const profile: SessionComposerProfile = {
    ...(command.model ? { model: command.model } : {}),
    ...(command.thinkingLevel !== undefined ? { thinkingLevel: command.thinkingLevel } : {}),
    ...(command.orchestrationSchemeId !== undefined
      ? { orchestrationSchemeId: command.orchestrationSchemeId.trim() }
      : {}),
    ...(command.delegationDisabled !== undefined
      ? { delegationDisabled: command.delegationDisabled }
      : {}),
    ...(command.systemPromptPresetId !== undefined
      ? { systemPromptPresetId: command.systemPromptPresetId.trim() }
      : {}),
  };
  if (isEmptySessionComposerProfile(profile)) {
    return fail(
      requestId,
      command.type,
      'model, thinkingLevel, orchestrationSchemeId, delegationDisabled, or systemPromptPresetId is required',
    );
  }
  const presetId = profile.systemPromptPresetId;
  if (
    presetId !== undefined &&
    presetId !== '' &&
    presetId !== SYSTEM_PROMPT_INHERIT_ID &&
    presetId !== SYSTEM_PROMPT_BUILTIN_ID &&
    !isValidSystemPromptPresetId(presetId)
  ) {
    return fail(
      requestId,
      command.type,
      `invalid system prompt preset id "${presetId}"`,
    );
  }
  // A scheme deleted from Settings later is fine to keep: Desktop falls back
  // to freehand on read. Only malformed ids are refused here.
  const schemeId = profile.orchestrationSchemeId;
  let executorModel: ModelRef | undefined;
  try {
    executorModel = schemeId ? parseFusionExecutorSelection(schemeId) : undefined;
  } catch {
    return fail(requestId, command.type, 'Invalid Fusion executor selection');
  }
  if (
    !executorModel &&
    schemeId !== undefined &&
    schemeId !== ORCHESTRATION_SCHEME_OFF_ID &&
    !isValidOrchestrationSchemeId(schemeId)
  ) {
    return fail(
      requestId,
      command.type,
      `invalid orchestration scheme id "${schemeId}" (expected [a-z0-9-]+ or off)`,
    );
  }

  const indexPath = getPiwinSessionIndexPath(getPiwinRoot(context.piwinRoot));
  const existing = await getSessionRecord(indexPath, command.sessionId);
  if (!existing) {
    return fail(requestId, command.type, `Unknown session: ${command.sessionId}`);
  }

  if (executorModel || command.model) {
    const config = await context.loadConfig();
    if (executorModel) {
      const executor = findEnabledModel(config, executorModel.providerId, executorModel.modelId);
      if (!executor || !modelSupportsCapability(executor, 'chat')) {
        return fail(requestId, command.type, 'Fusion executor is not an enabled chat model');
      }
    }
    if (command.model) {
      const configured = findEnabledModel(config, command.model.providerId, command.model.modelId);
      if (!configured || !modelSupportsCapability(configured, 'chat')) {
        return fail(
          requestId,
          command.type,
          `model-unavailable: ${command.model.providerId}/${command.model.modelId} is not an enabled chat model`,
        );
      }
    }
  }

  await persistSessionComposerProfile(
    context.piwinRoot === undefined ? {} : { piwinRoot: context.piwinRoot },
    command.sessionId,
    profile,
  );

  const record = await getSessionRecord(indexPath, command.sessionId);
  if (!record) {
    return fail(requestId, command.type, `Unknown session: ${command.sessionId}`);
  }

  const session = indexRecordToSummary(record);
  const unchanged = composerProfileUnchanged(existing, record);
  if (!unchanged) {
    context.push(
      sessionIndexUpdatedPush({
        op: 'updated',
        sessionId: command.sessionId,
        session,
      }),
    );
  }

  return ok(requestId, command.type, { ok: true, unchanged, session });
}
