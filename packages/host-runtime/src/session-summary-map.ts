import type { SessionIndexRecord, SessionScope, SessionSummary } from '@piwin/contracts';
import { scopeFromIndexRecord, workingDirectoryFromIndexRecord } from './session-scope.js';

/** Map product session index records to IPC SessionSummary. */
export function indexRecordToSummary(
  record: Pick<
    SessionIndexRecord,
    | 'id'
    | 'projectPath'
    | 'scope'
    | 'workingDirectory'
    | 'name'
    | 'nameSource'
    | 'updatedAt'
    | 'messageCount'
    | 'lastPreview'
    | 'parentSessionId'
    | 'depth'
    | 'kind'
    | 'sideChatRelation'
    | 'subagentStatus'
    | 'task'
    | 'subagentInvocationId'
    | 'subagentTaskId'
    | 'subagentParentRunId'
    | 'subagentBatchRunId'
    | 'subagentParentToolCallId'
    | 'mergedAt'
    | 'mergeMessageId'
    | 'summaryPreview'
    | 'isPinned'
    | 'pinnedAt'
    | 'isArchived'
    | 'archivedAt'
    | 'subagentMode'
    | 'subagentApplyPolicy'
    | 'worktreePath'
    | 'worktreeBranch'
    | 'subagentRole'
    | 'subagentRuntime'
    | 'subagentLifecycle'
    | 'origin'
    | 'model'
    | 'thinkingLevel'
    | 'knowledgeBaseIds'
    | 'disabledMcpServerIds'
    | 'systemPromptPresetId'
    | 'storage'
    | 'backend'
  >,
): SessionSummary {
  const scope: SessionScope = scopeFromIndexRecord(record);
  const workingDirectory = workingDirectoryFromIndexRecord(record);
  const summary: SessionSummary = {
    id: record.id,
    scope,
    workingDirectory,
    projectPath: record.projectPath,
    updatedAt: record.updatedAt,
    messageCount: record.messageCount,
  };
  if (record.name) summary.name = record.name;
  if (record.nameSource) summary.nameSource = record.nameSource;
  if (record.model) summary.model = record.model;
  if (record.thinkingLevel !== undefined) summary.thinkingLevel = record.thinkingLevel;
  if (record.knowledgeBaseIds && record.knowledgeBaseIds.length > 0) {
    summary.knowledgeBaseIds = record.knowledgeBaseIds;
  }
  if (record.disabledMcpServerIds && record.disabledMcpServerIds.length > 0) {
    summary.disabledMcpServerIds = record.disabledMcpServerIds;
  }
  if (record.systemPromptPresetId) {
    summary.systemPromptPresetId = record.systemPromptPresetId;
  }
  if (record.lastPreview) summary.lastPreview = record.lastPreview;
  if (record.parentSessionId) summary.parentSessionId = record.parentSessionId;
  if (typeof record.depth === 'number') summary.depth = record.depth;
  if (record.kind) summary.kind = record.kind;
  if (record.sideChatRelation) summary.sideChatRelation = record.sideChatRelation;
  if (record.subagentStatus) summary.subagentStatus = record.subagentStatus;
  if (record.task) summary.task = record.task;
  if (record.subagentInvocationId) summary.subagentInvocationId = record.subagentInvocationId;
  if (record.subagentTaskId) summary.subagentTaskId = record.subagentTaskId;
  if (record.subagentParentRunId) summary.subagentParentRunId = record.subagentParentRunId;
  if (record.subagentBatchRunId) summary.subagentBatchRunId = record.subagentBatchRunId;
  if (record.subagentParentToolCallId) {
    summary.subagentParentToolCallId = record.subagentParentToolCallId;
  }
  if (record.mergedAt) summary.mergedAt = record.mergedAt;
  if (record.mergeMessageId) summary.mergeMessageId = record.mergeMessageId;
  if (record.summaryPreview) summary.summaryPreview = record.summaryPreview;
  if (record.isPinned === true) summary.isPinned = true;
  if (record.pinnedAt) summary.pinnedAt = record.pinnedAt;
  if (record.isArchived === true) summary.isArchived = true;
  if (record.archivedAt) summary.archivedAt = record.archivedAt;
  if (record.subagentMode) summary.subagentMode = record.subagentMode;
  if (record.subagentApplyPolicy) summary.subagentApplyPolicy = record.subagentApplyPolicy;
  if (record.subagentRole) summary.subagentRole = record.subagentRole;
  if (record.worktreePath) summary.worktreePath = record.worktreePath;
  if (record.worktreeBranch) summary.worktreeBranch = record.worktreeBranch;
  // CE-SUB-PROF: safe projection of runtime snapshot (no secrets/skill bodies).
  const snapshot = record.subagentRuntime;
  if (snapshot) {
    if (snapshot.profileId) summary.subagentProfileId = snapshot.profileId;
    if (snapshot.model) summary.subagentModel = snapshot.model;
    if (snapshot.thinkingLevel) summary.subagentThinkingLevel = snapshot.thinkingLevel;
    if (!summary.subagentMode) summary.subagentMode = snapshot.isolation;
  }
  // CE-SUB-LIFE: orthogonal state axes + full blob (taskOutcome lives here).
  const lifecycle = record.subagentLifecycle;
  if (lifecycle) {
    summary.subagentExecutionStatus = lifecycle.executionStatus;
    summary.subagentSummaryStatus = lifecycle.summaryStatus;
    summary.subagentIntegrationStatus = lifecycle.integrationStatus;
    summary.subagentLifecycle = lifecycle;
  }
  if (record.origin) {
    summary.origin = record.origin;
  }
  if (record.storage && record.storage.state !== 'local') {
    summary.storage = record.storage;
  }
  // ADR 0082: only the agent id reaches clients; the native session id and
  // observed version stay Host-side.
  if (record.backend !== undefined && record.backend.agentId !== 'pi') {
    summary.backend = { agentId: record.backend.agentId };
  }
  return summary;
}
