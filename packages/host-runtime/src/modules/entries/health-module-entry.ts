/**
 * Runtime entry for the `health` official feature module (ADR 0106).
 */
import { APPLE_HEALTH_READ_CONTEXT_CAPABILITY_ID } from '@piwin/contracts';
import { loadPiwinConfig } from '../../config-store.js';
import { handleHealthCommand } from '../../commands/health-commands.js';
import { createHealthReadContextTool } from '../../health-read-context-tool.js';
import { HealthSummaryService } from '../../health-summary-service.js';
import { HealthToolRunBudget } from '../../health-tool-run-budget.js';
import { healthProviderDisclosure, isExplicitAppleHealthTurn } from '../../health-turn-display.js';
import { getPiwinRoot } from '../../paths.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const healthModuleEntry: OfficialHostModuleEntry = {
  id: 'health',

  initSync(deps, options) {
    const resolvedPiwinRoot = getPiwinRoot(options.piwinRoot);
    deps.healthToolRunBudget ??= new HealthToolRunBudget();
    const healthSummaries = new HealthSummaryService({
      piwinRoot: resolvedPiwinRoot,
      loadConfig: () => loadPiwinConfig(options.piwinRoot),
      runCommand: (command) => deps.handleCommand(command),
      onError: (error) =>
        deps.push({
          type: 'host/log',
          level: 'warn',
          message: `health summaries: ${error.message}`,
        }),
    });
    deps.healthSummaries = healthSummaries;
    let nextOptions = options;
    if (options.clientToolExecution !== undefined) {
      nextOptions = {
        ...options,
        clientToolExecution: healthSummaries.wrapExecutionPort(options.clientToolExecution),
      };
    }
    healthSummaries.start();
    return nextOptions;
  },

  async dispose(deps) {
    deps.healthTurnBySession.clear();
    deps.healthSummaries?.stop();
    deps.healthSummaries = undefined;
  },

  handleDomainCommand(command, requestId, context) {
    return handleHealthCommand(command, requestId, context);
  },

  async buildSessionTools(ctx) {
    const deviceTools = ctx.deviceTools;
    if (
      deviceTools === undefined ||
      !deviceTools.execution.hasCapableDevice(APPLE_HEALTH_READ_CONTEXT_CAPABILITY_ID)
    ) {
      return [];
    }
    return [
      createHealthReadContextTool({
        execution: deviceTools.execution,
        budget: deviceTools.healthBudget,
        chartHint: ctx.artifactCapability
          ? ctx.artifactCapability.enabled
          : Boolean(ctx.config?.artifact.enabled),
        ...(deviceTools.readHealthCache === undefined
          ? {}
          : { readCache: deviceTools.readHealthCache }),
        ...(deviceTools.resolveHealthDisplay === undefined
          ? {}
          : { resolveDisplay: deviceTools.resolveHealthDisplay }),
      }),
    ];
  },

  getHealthProviderDisclosure(model, config) {
    return healthProviderDisclosure(model, config);
  },

  isExplicitAppleHealthTurn(refs) {
    return isExplicitAppleHealthTurn(refs);
  },

  releaseHealthRunBudget(deps, runId) {
    deps.healthToolRunBudget?.release(runId);
  },
};

export default healthModuleEntry;
