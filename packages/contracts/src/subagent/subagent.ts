/**
 * 产品层子代理的隔离模式、变更应用策略与创建选项（CE-SUB）。
 * 独立于 Pi 内核，供编排调度、Profile 配置与子会话创建入口共用。
 *
 * CE-SUB: product-layer sub-agent isolation modes (not Pi fork).
 */

import type { SubagentDeliveryIntent } from './subagent-delivery.js';
import type { SubagentCapability } from './subagent-profile.js';

/** 子代理工作区隔离模式：`readonly` 直接在父目录只读访问，`worktree` 分配独立 Git worktree 隔离修改。 */
export type SubagentIsolationMode = 'readonly' | 'worktree';

/** worktree 代码改动写回主工作区的策略：`none` 不应用、`auto` 自动应用、`explicit` 需显式批准并受 `allowedOutputPaths` 限制。 */
export type SubagentApplyPolicy = 'none' | 'auto' | 'explicit';

/** 创建子代理会话时的完整选项，包含隔离与交付方式，以及 Host 预解析好的角色、能力与技能白名单。 */
export type SubagentSpawnOptions = {
  mode?: SubagentIsolationMode;
  applyPolicy?: SubagentApplyPolicy;
  deliveryIntent?: SubagentDeliveryIntent;
  /** Only used when applyPolicy is explicit; paths relative to project root. */
  allowedOutputPaths?: string[];
  retainWorktree?: boolean;
  /**
   * Product call name from an orchestration scheme roster (e.g. scout).
   * Distinct from `profileId`, which is the capability recipe.
   */
  role?: string;
  /**
   * Profile id resolved by the Host before child creation. Model-facing
   * callers may pass this; the Host validates it against Settings/built-ins.
   */
  profileId?: string;
  /**
   * Resolved product capability allowlist. The Host fills this from the
   * profile + caller restrictions; callers cannot widen it beyond the profile.
   */
  capabilities?: SubagentCapability[];
  /**
   * Resolved skill allowlist. The Host fills this from the profile intersected
   * with globally enabled skills.
   */
  skillIds?: string[];
};

/** 子代理关联的 Git worktree 基本信息（目录路径、分支名及是否标记保留）。 */
export type SubagentWorktreeInfo = {
  path: string;
  branch: string;
  retained?: boolean;
};
