/**
 * Marketplace mutations. Each install descriptor / removal route maps to the
 * existing domain command the Host already owns — there is no marketplace
 * install authority here. Operation state follows real request phases, and
 * every flow ends by re-reading the Host inventory instead of patching it.
 */
import { useRef, useState } from 'react';
import type {
  AgentPluginSource,
  ExtensionsUninstallData,
  HostCommand,
  HostResponse,
  MarketplaceCatalogEntry,
  MarketplaceInstalledItem,
  McpServerHealth,
  SkillsUpdateData,
} from '@piwin/contracts';
import { isOptionalFeatureModuleId } from '@piwin/contracts';
import { isDesktopShellRuntime, pickProjectDirectory } from '../../files/pick-project-directory.js';
import type { DesktopLocale } from '../../i18n/desktop-locale.js';
import { describeSkillSourceUpdate, entryName } from './marketplace-copy.js';
import { applyExtensionsToSession, describeExtensionChange } from './marketplace-session-apply.js';
import type { MarketOperation, MarketplaceToast } from './marketplace-types.js';
import { isOfficialModuleItem } from './marketplace-view-model.js';

type Request = (command: HostCommand) => Promise<HostResponse>;

export type MarketplaceActions = {
  operations: Readonly<Record<string, MarketOperation>>;
  install: (
    entry: MarketplaceCatalogEntry,
    installOptions?: { packagePath?: string },
  ) => Promise<void>;
  update: (entry: MarketplaceCatalogEntry, installed?: MarketplaceInstalledItem) => Promise<void>;
  remove: (item: MarketplaceInstalledItem) => Promise<void>;
  /** Re-install a git-installed skill from its recorded source (`item.sourceUpdate`). */
  updateFromSource: (item: MarketplaceInstalledItem) => Promise<void>;
  toggle: (item: MarketplaceInstalledItem) => Promise<void>;
};

class MarketplaceRequestError extends Error {
  override readonly name = 'MarketplaceRequestError';
}

async function send(request: Request, command: HostCommand): Promise<unknown> {
  const response = await request(command);
  if (!response.success) throw new MarketplaceRequestError(response.error);
  return response.data;
}

/** Install or replace an adapter artifact. A revision change needs an explicit yes. */
async function installAgentArtifact(
  request: Request,
  source: AgentPluginSource,
  name: string,
  confirmMigration: ((entryName: string) => Promise<boolean>) | undefined,
): Promise<void> {
  try {
    await send(request, { type: 'agents/install', source });
  } catch (error) {
    if (
      !(error instanceof MarketplaceRequestError) ||
      !error.message.includes('requires-migration')
    )
      throw error;
    if (confirmMigration === undefined || !(await confirmMigration(name))) {
      throw new MarketplaceRequestError('agent-update-requires-migration: confirmation required');
    }
    await send(request, { type: 'agents/install', source, confirmMigration: true });
  }
}

export function useMarketplaceActions(options: {
  locale?: DesktopLocale | undefined;
  sessionId?: string | null | undefined;
  request: Request;
  refreshInventory: () => Promise<void>;
  showToast: (toast: MarketplaceToast) => void;
  confirmMigration?: (entryName: string) => Promise<boolean>;
  /** Follow-up offered on a successful install, e.g. "Try it" with the first example. */
  installFollowUp?: (entry: MarketplaceCatalogEntry) => MarketplaceToast['action'];
}): MarketplaceActions {
  const zh = options.locale === 'zh-CN';
  const [operations, setOperations] = useState<Record<string, MarketOperation>>({});
  const optionsRef = useRef(options);
  optionsRef.current = options;

  function setOperation(key: string, operation: MarketOperation | null): void {
    setOperations((current) => {
      const next = { ...current };
      if (operation === null) delete next[key];
      else next[key] = operation;
      return next;
    });
  }

  async function run(
    key: string,
    name: string,
    body: (phase: (operation: MarketOperation) => void) => Promise<MarketplaceToast>,
    followUp?: MarketplaceToast['action'],
  ): Promise<void> {
    const { refreshInventory, showToast } = optionsRef.current;
    try {
      const toast = await body((operation) => setOperation(key, operation));
      showToast(toast.type === 'success' && followUp ? { ...toast, action: followUp } : toast);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast({
        type: 'error',
        title: zh ? `[${name}] 操作失败` : `[${name}] failed`,
        text: message,
      });
    } finally {
      setOperation(key, null);
      await refreshInventory();
    }
  }

  async function install(
    entry: MarketplaceCatalogEntry,
    installOptions?: { packagePath?: string },
  ): Promise<void> {
    const { request, sessionId, locale } = optionsRef.current;
    const name = entryName(entry, locale);
    const descriptor = entry.install;
    let resolvedPackagePath = installOptions?.packagePath?.trim();
    if (descriptor.kind === 'official-module' && !resolvedPackagePath) {
      if (!isDesktopShellRuntime()) {
        optionsRef.current.showToast({
          type: 'info',
          title: zh ? `[${name}] 需要模块目录` : `[${name}] requires package path`,
          text: zh
            ? '请在详情弹窗中输入已解压的官方模块包目录。'
            : 'Enter the extracted official module folder path in the detail dialog.',
        });
        return;
      }
      const picked = await pickProjectDirectory({
        title: zh ? '选择解压后的官方模块包文件夹' : 'Select the extracted official module folder',
      });
      if (!picked) return;
      resolvedPackagePath = picked;
    }
    await run(
      entry.entryId,
      name,
      async (phase) => {
        phase('installing');
        switch (descriptor.kind) {
          case 'official-module': {
            const data = (await send(request, {
              type: 'modules/install',
              packagePath: resolvedPackagePath!,
              expectedModuleId: descriptor.moduleId,
            })) as { restartRequired?: boolean };
            return {
              type: 'success',
              title: zh ? `[${name}] 模块包已安装` : `[${name}] module installed`,
              text: data.restartRequired
                ? zh
                  ? '等当前任务结束后，重启 Host 即可生效；本机可完全退出 Piwin 再重新打开。'
                  : 'Restart the Host after current work completes to activate.'
                : zh
                  ? '模块配置已保存。'
                  : 'Module configuration saved.',
            };
          }
          case 'agent':
            await installAgentArtifact(
              request,
              descriptor.source,
              name,
              optionsRef.current.confirmMigration,
            );
            return {
              type: 'success',
              title: zh ? `[${name}] 适配插件已安装` : `[${name}] adapter installed`,
              text: zh
                ? '在 外部智能体 设置中检测 Host CLI 并登录。安装插件不表示 CLI 已就绪。已有会话不会自动换修订。'
                : 'Check the Host CLI and sign in in External Agents. Adapter installation does not mean the CLI is ready. Existing sessions are not moved to another revision.',
            };
          case 'pi-package': {
            await send(request, { type: 'marketplace/package-install', source: descriptor.source });
            phase('applying');
            return describeExtensionChange(
              name,
              'installed',
              await applyExtensionsToSession(request, sessionId),
              locale,
            );
          }
          case 'managed-extension': {
            const installed = (await send(request, {
              type: 'extensions/install',
              source: descriptor.source,
              ...(descriptor.name ? { name: descriptor.name } : {}),
            })) as { extensionId: string; configuredEnabled?: boolean };
            if (installed.configuredEnabled !== true) {
              phase('enabling');
              await send(request, {
                type: 'extensions/set_enabled',
                extensionId: installed.extensionId,
                enabled: true,
              });
            }
            phase('applying');
            return describeExtensionChange(
              name,
              'installed',
              await applyExtensionsToSession(request, sessionId),
              locale,
            );
          }
          case 'skill': {
            await send(request, {
              type: 'skills/install',
              source: descriptor.source,
              ...(descriptor.name ? { name: descriptor.name } : {}),
            });
            return {
              type: 'success',
              title: zh ? `[${name}] 已安装` : `[${name}] installed`,
              text: zh ? '下一条消息起即可使用。' : 'Usable from your next message.',
            };
          }
          case 'mcp': {
            await send(request, {
              type: 'mcp/registry-install-draft',
              serverId: descriptor.serverId,
              draft: descriptor.draft,
            });
            phase('starting');
            const started = (await send(request, {
              type: 'mcp/start',
              serverId: descriptor.serverId,
            })) as {
              health: McpServerHealth;
            };
            const health = started.health;
            if (health.status === 'running' && !health.lastError) {
              return {
                type: 'success',
                title: zh ? `[${name}] 已连接` : `[${name}] connected`,
                text: zh
                  ? `发现 ${health.toolCount} 个工具。`
                  : `${health.toolCount} tools discovered.`,
              };
            }
            return {
              type: 'warning',
              title: zh ? `[${name}] 已保存配置` : `[${name}] saved`,
              text: zh
                ? `但启动失败：${health.lastError ?? health.status}`
                : `but it did not start: ${health.lastError ?? health.status}`,
            };
          }
        }
      },
      optionsRef.current.installFollowUp?.(entry),
    );
  }

  async function update(
    entry: MarketplaceCatalogEntry,
    installed?: MarketplaceInstalledItem,
  ): Promise<void> {
    const { request, sessionId, locale } = optionsRef.current;
    const name = entryName(entry, locale);
    const descriptor = entry.install;
    await run(entry.entryId, name, async (phase) => {
      phase('updating');
      switch (descriptor.kind) {
        case 'agent':
          await installAgentArtifact(
            request,
            descriptor.source,
            name,
            optionsRef.current.confirmMigration,
          );
          return {
            type: 'success',
            title: zh ? `[${name}] 适配插件已检查` : `[${name}] adapter checked`,
            text: zh
              ? '已有会话不会自动迁移到不同修订。'
              : 'Existing sessions are not silently migrated to another revision.',
          };
        case 'official-module':
          return {
            type: 'info',
            title: zh ? `[${name}] 随应用版本管理` : `[${name}] follows app release`,
            text: zh ? '官方核心模块随 Piwin 版本更新。' : 'Core modules update with Piwin releases.',
          };
        case 'pi-package': {
          await send(request, { type: 'marketplace/package-install', source: descriptor.source });
          phase('applying');
          return describeExtensionChange(
            name,
            'updated',
            await applyExtensionsToSession(request, sessionId),
            locale,
          );
        }
        case 'managed-extension': {
          const res = (await send(request, {
            type: 'extensions/install',
            source: descriptor.source,
            ...(descriptor.name ? { name: descriptor.name } : {}),
          })) as { extensionId: string; configuredEnabled?: boolean };
          if (installed?.enabled !== false && res.configuredEnabled !== true) {
            phase('enabling');
            await send(request, {
              type: 'extensions/set_enabled',
              extensionId: res.extensionId,
              enabled: true,
            });
          }
          phase('applying');
          return describeExtensionChange(
            name,
            'updated',
            await applyExtensionsToSession(request, sessionId),
            locale,
          );
        }
        case 'skill': {
          await send(request, {
            type: 'skills/install',
            source: descriptor.source,
            ...(descriptor.name ? { name: descriptor.name } : {}),
          });
          return {
            type: 'success',
            title: zh ? `[${name}] 已更新` : `[${name}] updated`,
            text: zh ? '下一条消息起即可使用。' : 'Usable from your next message.',
          };
        }
        case 'mcp': {
          await send(request, {
            type: 'mcp/registry-install-draft',
            serverId: descriptor.serverId,
            draft: descriptor.draft,
          });
          phase('starting');
          const started = (await send(request, {
            type: 'mcp/start',
            serverId: descriptor.serverId,
          })) as { health: McpServerHealth };
          const health = started.health;
          if (health.status === 'running' && !health.lastError) {
            return {
              type: 'success',
              title: zh ? `[${name}] 已更新并连接` : `[${name}] updated & connected`,
              text: zh
                ? `发现 ${health.toolCount} 个工具。`
                : `${health.toolCount} tools discovered.`,
            };
          }
          return {
            type: 'warning',
            title: zh ? `[${name}] 已更新配置` : `[${name}] updated`,
            text: zh
              ? `但启动失败：${health.lastError ?? health.status}`
              : `but it did not start: ${health.lastError ?? health.status}`,
          };
        }
      }
    });
  }

  async function remove(item: MarketplaceInstalledItem): Promise<void> {
    const { request, sessionId, locale } = optionsRef.current;
    const route = item.removal;
    if (!route) return;
    await run(item.installationKey, item.name, async (phase) => {
      phase('removing');
      switch (route.command) {
        case 'agents/uninstall':
          await send(request, { type: 'agents/uninstall', agentId: item.capabilityId });
          return {
            type: 'success',
            title: zh ? '适配插件已卸载' : 'Adapter removed',
            text: zh
              ? '历史和用户 CLI 已保留；当前 Run 可继续至结束。'
              : 'History and user CLI preserved; current Runs may finish.',
          };
        case 'extensions/uninstall': {
          const data = (await send(request, {
            type: 'extensions/uninstall',
            extensionId: item.capabilityId,
            ...(item.availability === 'pending-removal' ? { force: true } : {}),
          })) as ExtensionsUninstallData;
          phase('applying');
          const outcome = await applyExtensionsToSession(request, sessionId);
          const toast = describeExtensionChange(item.name, 'removed', outcome, locale);
          return data.state === 'pending-removal' && outcome.kind !== 'failed'
            ? {
                ...toast,
                text: zh
                  ? '已停止加载；仍在使用它的会话结束后清理文件。'
                  : 'No longer loaded; files are cleaned up once sessions using it move on.',
              }
            : toast;
        }
        case 'marketplace/package-remove': {
          await send(request, {
            type: 'marketplace/package-remove',
            packageSource: route.packageSource,
          });
          phase('applying');
          return describeExtensionChange(
            item.name,
            'removed',
            await applyExtensionsToSession(request, sessionId),
            locale,
          );
        }
        case 'skills/uninstall':
          await send(request, { type: 'skills/uninstall', skillId: item.capabilityId });
          return {
            type: 'success',
            title: zh ? `[${item.name}] 已卸载` : `[${item.name}] removed`,
            text: '',
          };
        case 'mcp/remove':
          await send(request, { type: 'mcp/remove', serverId: item.capabilityId });
          return {
            type: 'success',
            title: zh ? `[${item.name}] 已移除` : `[${item.name}] removed`,
            text: zh ? '服务已停止并从配置中删除。' : 'Server stopped and removed from config.',
          };
        case 'modules/uninstall': {
          const data = (await send(request, {
            type: 'modules/uninstall',
            moduleId: route.moduleId,
          })) as { restartRequired?: boolean };
          return {
            type: 'success',
            title: zh ? `[${item.name}] 已卸载` : `[${item.name}] uninstalled`,
            text: data.restartRequired
              ? zh
                ? '已有本地数据已保留；重启 Host 后生效。'
                : 'Local data is preserved; takes effect after restarting the Host.'
              : zh
                ? '已有本地数据已保留。'
                : 'Local data is preserved.',
          };
        }
      }
    });
  }

  async function updateFromSource(item: MarketplaceInstalledItem): Promise<void> {
    const route = item.sourceUpdate;
    if (!route) return;
    const { request, locale } = optionsRef.current;
    await run(item.installationKey, item.name, async (phase) => {
      phase('updating');
      const data = (await send(request, {
        type: route.command,
        skillId: item.capabilityId,
      })) as SkillsUpdateData;
      return describeSkillSourceUpdate(item.name, data, locale);
    });
  }

  async function toggle(item: MarketplaceInstalledItem): Promise<void> {
    const { request, sessionId, locale } = optionsRef.current;
    const enabled = !item.enabled;
    await run(item.installationKey, item.name, async (phase) => {
      phase('toggling');
      if (item.kind === 'agent') {
        await send(request, { type: 'agents/set-enabled', agentId: item.capabilityId, enabled });
        return {
          type: 'success',
          title: enabled
            ? zh
              ? 'Agent 已启用'
              : 'Agent enabled'
            : zh
              ? 'Agent 已停用'
              : 'Agent disabled',
          text: zh
            ? '只影响新的 Run，当前任务不会被中断。'
            : 'Applies to new Runs; current work is not interrupted.',
        };
      }
      if (item.kind === 'skill') {
        await send(request, { type: 'skills/set_enabled', skillId: item.capabilityId, enabled });
        return {
          type: 'success',
          title: zh
            ? `[${item.name}] ${enabled ? '已启用' : '已停用'}`
            : `[${item.name}] ${enabled ? 'enabled' : 'disabled'}`,
          text: '',
        };
      }
      if (isOfficialModuleItem(item)) {
        const rawModuleId = item.capabilityId.replace(/^piwin-module-/, '');
        if (!isOptionalFeatureModuleId(rawModuleId)) {
          throw new MarketplaceRequestError(`Unknown official module: ${item.capabilityId}`);
        }
        const data = (await send(request, {
          type: 'modules/set-enabled',
          moduleId: rawModuleId,
          enabled,
        })) as { restartRequired?: boolean };
        return {
          type: 'success',
          title: zh
            ? `[${item.name}] ${enabled ? '已启用' : '已停用'}`
            : `[${item.name}] ${enabled ? 'enabled' : 'disabled'}`,
          text: data.restartRequired
            ? zh
              ? '等当前任务结束后，重启 Host 即可生效（不会删除已有数据）。'
              : 'Restart the Host after current work completes (local data preserved).'
            : zh
              ? '模块配置已保存。'
              : 'Module configuration saved.',
        };
      }
      await send(request, {
        type: 'extensions/set_enabled',
        extensionId: item.capabilityId,
        enabled,
        ...(item.source === 'pi-native' ? { managed: false } : {}),
      });
      phase('applying');
      return describeExtensionChange(
        item.name,
        enabled ? 'enabled' : 'disabled',
        await applyExtensionsToSession(request, sessionId),
        locale,
      );
    });
  }

  return { operations, install, update, remove, updateFromSource, toggle };
}
