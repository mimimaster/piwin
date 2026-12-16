/**
 * Recovery view rendered when the user opens a legacy deep link or subpage
 * belonging to an optional official feature module that is disabled or not
 * installed (ADR 0106). Never mounts the disabled workspace or triggers its
 * background queries.
 */
import type { ReactElement } from 'react';
import type { FeatureModuleId, FeatureModuleState } from '@piwin/contracts';
import { Button } from '@piwin/ui-kit';
import type { DesktopLocale } from '../i18n/desktop-locale';
import {
  formatFeatureModuleStatusLabel,
  getFeatureModuleDisplayName,
} from './feature-module-availability';

export type ModuleUnavailableViewProps = {
  moduleId: FeatureModuleId;
  moduleState?: FeatureModuleState | undefined;
  locale: DesktopLocale;
  onBack: () => void;
  onOpenModules?: (() => void) | undefined;
};

export function ModuleUnavailableView(props: ModuleUnavailableViewProps): ReactElement {
  const isZh = props.locale === 'zh-CN';
  const name = getFeatureModuleDisplayName(props.moduleId, isZh ? 'zh-CN' : 'en');
  const statusLabel = formatFeatureModuleStatusLabel(
    props.moduleState,
    isZh ? 'zh-CN' : 'en',
  );
  const notInstalled = props.moduleState?.installed === false;
  const restartRequired = props.moduleState?.restartRequired === true;

  const description = restartRequired
    ? isZh
      ? `「${name}」模块状态已变更，重启 Host 后生效。历史数据已保留在本地。`
      : `Changes to "${name}" take effect after restarting the Host. Your data is preserved on disk.`
    : notInstalled
      ? isZh
        ? `当前 Host 未安装「${name}」核心模块。已有用户数据保留在本地，可在「扩展市场 → 核心模块」安装官方模块包并重启 Host 恢复。`
        : `"${name}" is an optional core module not installed in this edition. Existing user data is preserved and can be restored from Marketplace → Core Modules.`
      : isZh
        ? `「${name}」核心模块当前已停用。已有用户数据保留在本地，可在「扩展市场 → 核心模块」重新启用并重启 Host 恢复。`
        : `"${name}" is currently disabled. Your existing data is preserved on disk and can be restored from Marketplace → Core Modules.`;

  return (
    <div
      className="module-unavailable-view"
      data-testid={`module-unavailable-${props.moduleId}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 32,
        height: '100%',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 12, opacity: 0.7 }}>{statusLabel}</div>
      <h2 style={{ margin: 0, fontSize: 18 }}>{name}</h2>
      <p style={{ margin: 0, maxWidth: 460, fontSize: 13, lineHeight: 1.6, opacity: 0.85 }}>
        {description}
      </p>
      <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
        <Button
          variant="secondary"
          onClick={props.onBack}
          data-testid="module-unavailable-back-btn"
        >
          {isZh ? '返回工作台' : 'Back to workspace'}
        </Button>
        {props.onOpenModules ? (
          <Button
            variant="primary"
            onClick={props.onOpenModules}
            data-testid="module-unavailable-manage-btn"
          >
            {isZh ? '前往扩展市场' : 'Open Marketplace'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
