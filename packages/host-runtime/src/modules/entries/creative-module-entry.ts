/**
 * Runtime entry for the `creative` official feature module (ADR 0106).
 */
import { handleCreativeCatalogCommand } from '../../commands/catalog-creative-commands.js';
import { buildImageGenTool } from '../../image-gen-tool.js';
import { getPiwinMediaDir } from '../../paths.js';
import { buildVideoGenTool } from '../../video-gen-tool.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const creativeModuleEntry: OfficialHostModuleEntry = {
  id: 'creative',

  handleCatalogCommand(command, requestId, context) {
    return handleCreativeCatalogCommand(command, requestId, context);
  },

  async buildSessionTools(ctx) {
    if (!ctx.config || !ctx.secretResolver || !ctx.rootDir) {
      return [];
    }
    const tools = [];
    const imageGenTool = buildImageGenTool({
      piwinRoot: ctx.rootDir,
      sessionId: ctx.sessionId,
      config: ctx.config,
      mediaConfig: {
        mediaRoot: getPiwinMediaDir(ctx.rootDir),
        maxPasteBytes: 10 * 1024 * 1024,
        allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      },
      secretResolver: ctx.secretResolver,
    });
    if (imageGenTool) {
      tools.push(imageGenTool);
    }
    const videoGenTool = buildVideoGenTool({
      piwinRoot: ctx.rootDir,
      sessionId: ctx.sessionId,
      config: ctx.config,
      mediaConfig: {
        mediaRoot: getPiwinMediaDir(ctx.rootDir),
        maxPasteBytes: 50 * 1024 * 1024,
        allowedMimeTypes: [
          'image/png',
          'image/jpeg',
          'image/webp',
          'video/mp4',
          'video/webm',
          'video/quicktime',
        ],
      },
      secretResolver: ctx.secretResolver,
    });
    if (videoGenTool) {
      tools.push(videoGenTool);
    }
    return tools;
  },
};

export default creativeModuleEntry;
