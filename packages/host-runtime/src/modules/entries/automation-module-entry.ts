/**
 * Runtime entry for the `automation` official feature module (ADR 0106).
 */
import {
  getCronStorePath,
  getHooksStorePath,
  loadHooks,
  runMatchingHooks,
  SessionTodoStore,
  upsertCronJob,
} from '@piwin/automation';
import { formatError, type AgentEvent, type HookEventName } from '@piwin/contracts';
import { handleAutomationCommand } from '../../commands/automation-commands.js';
import { loadPiwinConfig } from '../../config-store.js';
import type { HostRuntimeKernel } from '../../host-runtime-kernel.js';
import { getPiwinRoot } from '../../paths.js';
import { logRollbackFailure } from '../../rollback-cleanup.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

function hookEventForAgentEvent(event: AgentEvent): HookEventName | null {
  if (event.type === 'session/started') return 'agent_start';
  if (event.type === 'session/ended') return 'agent_end';
  if (event.type === 'message/start' && event.role === 'user') return 'turn_start';
  if (event.type === 'tool/end') return 'tool_execution_end';
  return null;
}

async function dispatchNamedHook(
  deps: HostRuntimeKernel,
  sessionId: string,
  hookEvent: HookEventName,
  toolName?: string,
): Promise<void> {
  const rootDir = getPiwinRoot(deps.options.piwinRoot);
  const config = await loadPiwinConfig(rootDir);
  if (config.automation?.enabled !== true || config.automation?.hooksEnabled !== true) {
    return;
  }
  const hooksDocument = await loadHooks(getHooksStorePath(rootDir));
  if (hooksDocument.hooks.length === 0) {
    return;
  }
  const projectPath = deps.sessionProjects.get(sessionId);
  const results = await runMatchingHooks(hooksDocument.hooks, {
    sessionId,
    event: hookEvent,
    ...(projectPath ? { projectPath } : {}),
    ...(toolName ? { toolName } : {}),
  });
  for (const result of results) {
    deps.push({
      type: 'host/log',
      level: result.ok ? 'info' : 'warn',
      message: result.ok
        ? `hook ${result.hookId} ok (${hookEvent})`
        : `hook ${result.hookId} failed: ${result.message ?? 'error'}`,
    });
  }
}

export const automationModuleEntry: OfficialHostModuleEntry = {
  id: 'automation',

  initSync(deps) {
    deps.todoStore ??= new SessionTodoStore();
  },

  handleDomainCommand(command, requestId, context) {
    return handleAutomationCommand(command, requestId, context);
  },

  async dispatchHooksForAgentEvent(deps, sessionId, event) {
    const hookEvent = hookEventForAgentEvent(event);
    if (!hookEvent) {
      return;
    }
    await dispatchNamedHook(deps, sessionId, hookEvent);
  },

  onRoutedAgentEvent(deps, sessionId, event) {
    void this.dispatchHooksForAgentEvent?.(deps, sessionId, event).catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `hook dispatch failed: ${formatError(error)}`,
      });
    });
  },

  onForegroundTurnTerminal(deps, run) {
    if (deps.turnEndHooksFired.has(run.runId)) {
      return;
    }
    deps.turnEndHooksFired.add(run.runId);
    void dispatchNamedHook(deps, run.sessionId, 'turn_end').catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `turn_end hook failed: ${formatError(error)}`,
      });
    });
  },

  async runCronJob(deps, job) {
    const rootDir = getPiwinRoot(deps.options.piwinRoot);
    const config = await loadPiwinConfig(rootDir);
    if (config.automation?.enabled !== true) {
      return { ok: false, message: 'automation disabled (config.automation.enabled)' };
    }
    if (config.automation?.cronEnabled !== true) {
      return { ok: false, message: 'cron disabled (config.automation.cronEnabled)' };
    }
    if (job.enabled !== true) {
      return { ok: false, message: `job ${job.id} is disabled` };
    }
    const now = new Date().toISOString();
    let promptSessionId: string | undefined;
    try {
      if (job.type === 'prompt') {
        const projectPath = job.projectPath;
        if (!projectPath) {
          throw new Error('prompt cron requires projectPath');
        }
        const text = job.promptText?.trim() || job.name;
        const session = await deps.createSession({
          projectPath,
          sessionName: `cron-${job.id.slice(0, 8)}`,
        });
        promptSessionId = session.id;
        await deps.bindSession(session, projectPath, `cron-${job.id.slice(0, 8)}`, {
          kind: 'main',
          depth: 0,
        });
        await session.prompt({ text: `[cron:${job.id}] ${text}` });
        const updated = {
          ...job,
          lastRunAt: now,
          lastStatus: 'ok' as const,
        };
        delete (updated as { lastError?: string }).lastError;
        await upsertCronJob(getCronStorePath(rootDir), updated);
        deps.push({ type: 'automation/cron_finished', jobId: job.id, ok: true });
        return { ok: true, message: `prompt session ${session.id}` };
      }
      throw new Error(`cron type ${job.type} not enabled in this slice`);
    } catch (error) {
      if (promptSessionId !== undefined) {
        await deps
          .disposeLiveSession(promptSessionId)
          .catch(logRollbackFailure('dispose-live-session', promptSessionId));
      }
      const message = formatError(error);
      const updated = {
        ...job,
        lastRunAt: now,
        lastStatus: 'error' as const,
        lastError: message,
      };
      await upsertCronJob(getCronStorePath(rootDir), updated);
      deps.push({
        type: 'automation/cron_finished',
        jobId: job.id,
        ok: false,
        message,
      });
      return { ok: false, message };
    }
  },
};

export default automationModuleEntry;
