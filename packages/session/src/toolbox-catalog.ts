import type { ToolPresentation } from '@piwin/contracts';

/** Scope transcript output reads to catalog metadata, even for routed MCP tools. */
export function isToolboxCatalogLookup(presentation: ToolPresentation | undefined): boolean {
  if (!presentation || presentation.routedToolName) {
    return false;
  }
  const title = presentation.title.trim().toLowerCase();
  if (title !== 'piwin_toolbox' && title !== 'tool catalog') {
    return false;
  }
  const verb = presentation.actionVerb?.trim().toLowerCase();
  return verb === 'tool discovery' || verb === 'mcp status';
}
