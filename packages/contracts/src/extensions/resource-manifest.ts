/**
 * 会话生效资源清单定义（spec §8.5）。
 * 描述经过信任与启用策略筛选后实际注入给 Pi 的技能、扩展与提示词集合；被拦截或被同名覆盖的资源不进入此清单。
 *
 * Active resource manifest contracts (spec §8.5).
 */

import type {
  ResourceId,
  ResourceKind,
  ResourceSource,
  ResourceShadowDiagnostic,
} from './resource.js';

/**
 * 传递给 Pi 的单个生效资源实例。
 * One active resource instance passed to Pi.
 */
export type ResourceInstance = {
  /** 规范化后的逻辑资源 ID。 */
  resourceId: ResourceId;
  /** 资源类别（如 `skill`、`extension`、`prompt`）。 */
  kind: ResourceKind;
  /** 资源展示名称。 */
  name: string;
  /** 可选资源说明。 */
  description?: string;
  /** 资源在本地文件系统中的绝对路径。 */
  path: string;
  /** 资源来源（如项目目录、用户全局目录或 `pi-native`）。 */
  source: ResourceSource;
  /** Host 可计算出的内容版本标识（如哈希或时间戳），用于缓存失效与变更检测。Immutable content identity when the Host can determine one. */
  contentRevision?: string;
  /** Pi 原生根目录标记；产品自身目录来源时为 undefined。Pi-native root marker; undefined for product roots. */
  piNativeRoot?: string;
  /** 托管模型提供方所属 ID；若设置，注册范围受限于该不可变路径。Managed provider owner; registration is restricted to this immutable path. */
  modelProviderId?: string;
};

/**
 * 某次会话实际生效的资源清单。
 * 仅包含通过信任与禁用检查的活跃条目；被拦截或被覆盖的条目留在 catalog/status 接口供排查。
 *
 * Only active instances. Blocked/shadowed entries stay in the catalog/status API.
 */
export type ResourceManifest = {
  /** 生效的技能资源列表。 */
  skills: ResourceInstance[];
  /** 生效的扩展资源列表。 */
  extensions: ResourceInstance[];
  /** 生效的提示词模板资源列表。 */
  prompts: ResourceInstance[];
  /** 同名遮蔽或重复 ID 产生的冲突诊断记录。 */
  diagnostics: ResourceShadowDiagnostic[];
};
