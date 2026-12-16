/**
 * Reads the snapshots the inventory projection needs from each owning service
 * (resource scanners, extension registry, MCP config/manager, session runtime)
 * and publishes `marketplace/inventory-updated` after capability mutations.
 */
import type {
  ExtensionDeploymentRecord,
  HostCommand,
  MarketplaceCapabilityKind,
  MarketplaceInstalledListData,
} from '@piwin/contracts';
import { formatError } from '@piwin/contracts';
import { createExtensionRevisionStore } from '@piwin/extensions';
import { listMarketplaceWithExtensions, matchCatalogEntry } from '@piwin/marketplace';
import { loadMcpConfig } from '@piwin/mcp';
import { getSessionRecord } from '@piwin/session';
import { loadCatalogResources } from '../commands/catalog-resources.js';
import { createAgentPluginInventory } from '../agent-plugin-inventory.js';
import type { HostCommandContext } from '../commands/host-command-context.js';
import { getPiwinRoot, getPiwinSessionIndexPath } from '../paths.js';
import { isConversationIndexRecord } from '../session-scope.js';
import { projectMarketplaceInventory, type InventorySessionView } from './inventory-projection.js';

export type ReadInventoryOptions = {
  sessionId?: string;
  projectPath?: string;
};

function latestDeploymentFor(
  deployments: readonly ExtensionDeploymentRecord[],
  sessionId: string,
): ExtensionDeploymentRecord | undefined {
  return deployments
    .filter((deployment) => deployment.sessionId === sessionId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
}

const inFlightInventoryReads = new Map<string, Promise<MarketplaceInstalledListData>>();

export async function readMarketplaceInventory(
  context: HostCommandContext,
  options: ReadInventoryOptions = {},
): Promise<MarketplaceInstalledListData> {
  const rootDir = getPiwinRoot(context.piwinRoot);
  const key = `${rootDir}\0${options.sessionId ?? ''}\0${options.projectPath ?? ''}`;
  const pending = inFlightInventoryReads.get(key);
  if (pending) {
    return pending;
  }
  const task = computeMarketplaceInventory(context, rootDir, options).finally(() => {
    if (inFlightInventoryReads.get(key) === task) {
      inFlightInventoryReads.delete(key);
    }
  });
  inFlightInventoryReads.set(key, task);
  return task;
}

async function computeMarketplaceInventory(
  context: HostCommandContext,
  rootDir: string,
  options: ReadInventoryOptions,
): Promise<MarketplaceInstalledListData> {
  const store = createExtensionRevisionStore(rootDir);
  await purgeUnreferencedExtensions(context);
  const [resources, managedRecords, mcpConfig, mcpHealth, catalog, agents, sessionPair] =
    await Promise.all([
      loadCatalogResources(rootDir, options.projectPath),
      store.listRecords(),
      loadMcpConfig(rootDir),
      context.getMcpManager().listHealth(),
      // Inventory reads must remain local even when remote indexes are slow.
      listMarketplaceWithExtensions({ cachedOnly: true }),
      createAgentPluginInventory(rootDir).list(),
      options.sessionId
        ? Promise.all([
            store.listDeployments(),
            getSessionRecord(getPiwinSessionIndexPath(rootDir), options.sessionId),
          ])
        : Promise.resolve(null),
    ]);
  let session: InventorySessionView | undefined;
  if (options.sessionId && sessionPair) {
    const loadedExtensions = context.getLoadedExtensions?.(options.sessionId);
    const [deployments, record] = sessionPair;
    const latestDeployment = latestDeploymentFor(deployments, options.sessionId);
    session = {
      ...(loadedExtensions ? { loadedExtensions } : {}),
      ...(latestDeployment ? { latestDeployment } : {}),
      ...(record && isConversationIndexRecord(record) ? { conversationOnly: true } : {}),
    };
  }
  const featureModules = context.getFeatureModuleSnapshot?.();
  return projectMarketplaceInventory({
    ...(featureModules ? { featureModules } : {}),
    agents,
    extensions: resources.extensions,
    managedRecords,
    skills: resources.skills,
    mcpServers: mcpConfig.mcpServers,
    mcpHealth,
    ...(session ? { session } : {}),
    matchCatalogEntry: (kind, capabilityId) => matchCatalogEntry(kind, capabilityId, catalog),
  });
}

/**
 * Catalog entries already present on this Host, by entry id. Cheap (no MCP
 * health, no session view) so agent tools can mark search results.
 */
export async function readInstalledCatalogEntryIds(piwinRoot: string): Promise<Set<string>> {
  const [resources, mcpConfig, catalog] = await Promise.all([
    loadCatalogResources(piwinRoot),
    loadMcpConfig(piwinRoot),
    // Inventory reads must remain local even when remote indexes are slow.
    listMarketplaceWithExtensions({ cachedOnly: true }),
  ]);
  const installed = new Set<string>();
  const mark = (kind: MarketplaceCapabilityKind, capabilityId: string): void => {
    const entry = matchCatalogEntry(kind, capabilityId, catalog);
    if (entry) installed.add(entry.entryId);
  };
  for (const agent of await createAgentPluginInventory(piwinRoot).list()) mark('agent', agent.agentId);
  for (const extension of resources.extensions) mark('extension', extension.id);
  for (const skill of resources.skills) mark('skill', skill.id);
  for (const serverId of Object.keys(mcpConfig.mcpServers)) mark('mcp', serverId);
  return installed;
}

/**
 * Finish any uninstall whose revisions no runtime holds anymore. Safe to call
 * often: it only deletes records already marked pending-removal.
 */
export async function purgeUnreferencedExtensions(context: HostCommandContext): Promise<string[]> {
  const referenced = context.listLoadedExtensionRevisions?.();
  if (referenced === undefined) {
    // Without runtime knowledge every revision might be live; keep the files.
    return [];
  }
  return createExtensionRevisionStore(getPiwinRoot(context.piwinRoot)).purgeRemoved(referenced);
}

const INVENTORY_MUTATIONS: ReadonlyMap<HostCommand['type'], MarketplaceCapabilityKind[]> = new Map<
  HostCommand['type'],
  MarketplaceCapabilityKind[]
>([
  ['agents/install', ['agent']],
  ['agents/set-enabled', ['agent']],
  ['agents/uninstall', ['agent']],
  ['extensions/install', ['extension']],
  ['extensions/set_enabled', ['extension']],
  ['extensions/uninstall', ['extension']],
  ['extensions/apply', ['extension']],
  // A Pi package can ship extensions and skills together.
  ['marketplace/package-install', ['extension', 'skill']],
  ['marketplace/package-remove', ['extension', 'skill']],
  ['skills/install', ['skill']],
  ['skills/uninstall', ['skill']],
  ['skills/update', ['skill']],
  ['skills/set_enabled', ['skill']],
  ['mcp/save', ['mcp']],
  ['mcp/start', ['mcp']],
  ['mcp/stop', ['mcp']],
  ['mcp/remove', ['mcp']],
  ['mcp/registry-install-draft', ['mcp']],
  ['modules/set-enabled', ['extension']],
  ['modules/install', ['extension']],
  ['modules/uninstall', ['extension']],
]);

export function inventoryKindsChangedBy(
  commandType: HostCommand['type'],
): readonly MarketplaceCapabilityKind[] | undefined {
  return INVENTORY_MUTATIONS.get(commandType);
}

/**
 * Broadcast the new inventory revision after a successful mutation. Failures
 * are logged, never thrown: the mutation itself already succeeded.
 */
export async function pushInventoryUpdated(
  context: HostCommandContext,
  changedKinds: readonly MarketplaceCapabilityKind[],
): Promise<void> {
  try {
    const inventory = await readMarketplaceInventory(context);
    context.push({
      type: 'marketplace/inventory-updated',
      revision: inventory.revision,
      changedKinds: [...changedKinds],
    });
  } catch (error) {
    context.push({
      type: 'host/log',
      level: 'warn',
      message: `marketplace inventory refresh failed: ${formatError(error)}`,
    });
  }
}

/** Lower-cased ids of every skill the Host can see; marks community search hits. */
export async function readInstalledSkillIds(piwinRoot: string): Promise<Set<string>> {
  const resources = await loadCatalogResources(piwinRoot);
  return new Set(resources.skills.map((skill) => skill.id.toLowerCase()));
}
