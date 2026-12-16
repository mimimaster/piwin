/**
 * Runtime entry for the `browser` official feature module (ADR 0106).
 */
import { createFastDecider } from '../../browser-fast-decider.js';
import { persistAndInspectBrowserScreenshot } from '../../browser-screenshot-inspect.js';
import { createBrowserToolDefinitions } from '../../browser-tools.js';
import { handleBrowserCommand } from '../../commands/browser-commands.js';
import {
  disposeBrowserSessions,
  ensureBrowserSession,
  ensureBrowserSessionBestEffort,
  releaseBrowserRun,
} from '../../host-browser-sessions.js';
import { buildWebPageRenderer } from '../../model-web-page-renderer.js';
import { applyPiwinPlaywrightBrowsersPath, getPiwinMediaDir, getPiwinRoot } from '../../paths.js';
import { findConfiguredModel } from '../../capabilities/search-route-resolver.js';
import { primaryModelSupportsImage } from '../../vision-delegation.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const browserModuleEntry: OfficialHostModuleEntry = {
  id: 'browser',

  initSync(_deps, options) {
    applyPiwinPlaywrightBrowsersPath(getPiwinRoot(options.piwinRoot));
  },

  async dispose(deps) {
    const errors = await disposeBrowserSessions(deps);
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Failed to dispose browser sessions');
    }
  },

  handleDomainCommand(command, requestId, context) {
    return handleBrowserCommand(command, requestId, context);
  },

  ensureBrowserSession(deps, sessionId) {
    return ensureBrowserSession(deps, sessionId);
  },

  ensureBrowserSessionBestEffort(deps, sessionId) {
    return ensureBrowserSessionBestEffort(deps, sessionId);
  },

  releaseBrowserRun(deps, sessionId, runId) {
    releaseBrowserRun(deps, sessionId, runId);
  },

  async prepareToolSurfaceSession(deps, sessionId) {
    await ensureBrowserSessionBestEffort(deps, sessionId);
  },

  buildWebPageRenderer() {
    return buildWebPageRenderer();
  },

  async buildSessionTools(ctx) {
    const browserSession = ctx.getBrowserSession?.();
    if (!browserSession) {
      return [];
    }
    const mediaRoot = getPiwinMediaDir(ctx.rootDir);
    const primarySupportsImage = ctx.config
      ? primaryModelSupportsImage(findConfiguredModel(ctx.config, ctx.model)?.model.input)
      : false;
    const fastDeciderConfig = ctx.config?.browser?.fastDecider;
    return createBrowserToolDefinitions(browserSession, {
      projectRoot: ctx.projectPath ?? ctx.rootDir ?? process.cwd(),
      ...(fastDeciderConfig ? { fastDecider: createFastDecider(fastDeciderConfig) } : {}),
      inspectScreenshot: async ({ jpegBytes, width, height, signal }) =>
        persistAndInspectBrowserScreenshot({
          jpegBytes,
          width,
          height,
          sessionId: ctx.sessionId,
          mediaRoot,
          piwinRoot: ctx.rootDir,
          primarySupportsImage,
          signal,
          ...(ctx.config ? { config: ctx.config } : {}),
          ...(ctx.secretResolver ? { secretResolver: ctx.secretResolver } : {}),
        }),
    });
  },
};

export default browserModuleEntry;
