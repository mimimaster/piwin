/**
 * Runtime entry for the `agent-backends` official feature module (ADR 0106).
 */
import {
  readBackendRequestUsage,
  readSessionUsageTotalsWithBackend,
} from '../../backend-request-usage.js';
import { handleAgentCliCommand } from '../../grok/agent-cli-service.js';
import { reconcileDisabledExternalAgentBackends } from '../../grok/grok-backend-reconcile.js';
import { composeExternalAgentBackend } from '../../grok/grok-compose.js';
import { handleExternalAgentCommand } from '../../grok/grok-host-commands.js';
import { maybeEstimateExternalSessionContext } from '../../session-external-context.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const agentBackendsModuleEntry: OfficialHostModuleEntry = {
  id: 'agent-backends',

  initSync(deps, options) {
    composeExternalAgentBackend(deps, options);
  },

  async dispose(deps) {
    if (deps.agentCliService) {
      await deps.agentCliService.dispose();
      deps.agentCliService = undefined;
    }
    if (deps.externalAgents) {
      await deps.externalAgents.dispose();
      deps.externalAgents = undefined;
    }
  },

  async handleEarlyCommand(deps, command, requestId) {
    const agentCli = await handleAgentCliCommand(deps, command, requestId);
    if (agentCli !== null) return agentCli;
    return handleExternalAgentCommand(deps, command, requestId);
  },

  reconcileExternalAgentBackends(deps) {
    return reconcileDisabledExternalAgentBackends(deps);
  },

  onRoutedAgentEvent(deps, sessionId, event) {
    if (event.type === 'message/end') {
      void maybeEstimateExternalSessionContext(deps, sessionId);
    }
  },

  readBackendRequestUsage(deps, from) {
    return readBackendRequestUsage(deps, from);
  },

  readSessionUsageTotalsWithBackend(deps, sessionId) {
    return readSessionUsageTotalsWithBackend(deps, sessionId);
  },
};

export default agentBackendsModuleEntry;
