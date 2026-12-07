/**
 * @module extension-compatibility
 * Pi 扩展的四级兼容性分级、降级标签与运行时准入规则。
 * 许多社区扩展（如 `pi-web-access`、`pi-mcp-adapter`）既有核心 Agent 工具，也附带终端主题或快捷键；
 * 采用“分级 + 降级”模型可让这类扩展在桌面端/Worker 中安全降级运行，而非一刀切拉黑。
 */
/**
 * Compatibility classification and degradation contracts for Pi Extensions.
 *
 * In piwin, extensions are not judged by a naive binary blacklist. Many
 * real-world community packages (e.g. `pi-web-access`, `pi-mcp-adapter`)
 * export essential Agent tools or hooks while also attaching auxiliary
 * TUI widgets, shortcuts, or themes.
 *
 * Instead of discarding packages that touch unsupported surface, piwin
 * uses a 4-tier grading system combined with granular degradation tags:
 *
 * 1. `compatible`: Clean agent tools/hooks with zero unsupported surface.
 * 2. `degraded`: Usable core capabilities, but auxiliary presentation
 *    features (shortcuts, custom renderers, TUI widgets) are no-oped or fallback.
 * 3. `incompatible`: Package has no agent capabilities (e.g. pure theme),
 *    or primary execution strictly blocks on unsupported TUI features.
 * 4. `unverified`: Package has not been indexed or static scan confidence is low
 *    (e.g. minified bundles, unresolved dynamic imports).
 */

/** 扩展四级兼容性分级：`compatible`（完全兼容）、`degraded`（核心可用、辅助功能降级）、`incompatible`（不兼容）、`unverified`（未验证或静态扫描置信度低）。 */
/**
 * 4-tier compatibility classification.
 */
export type ExtensionCompatibilityTier =
  | 'compatible'
  | 'degraded'
  | 'incompatible'
  | 'unverified';

/** 扩展在桌面端/Worker 中会触发安全降级的辅助特性标签（如 `theme` 主题、`shortcut` 快捷键、`tui-widget` 终端状态栏）。 */
/**
 * Granular tags for non-essential features that degrade in piwin's desktop/worker runtime.
 */
export type ExtensionDegradationTag =
  /**
   * Package declares theme definitions or calls `setTheme` / `registerTheme`.
   * In desktop, custom Pi TUI themes are ignored.
   */
  | 'theme'
  /**
   * Package registers keyboard shortcuts (`registerShortcut`, `registerKeybinding`).
   * In desktop, terminal hotkeys do not register, but underlying tools remain callable.
   */
  | 'shortcut'
  /**
   * Package provides custom TUI message/tool rendering (`renderCall`, `renderResult`, `registerMessageRenderer`).
   * In desktop, outputs fall back to standard Markdown / JSON card rendering.
   */
  | 'custom-renderer'
  /**
   * Package attempts to set TUI header, footer, or status bars (`setWidget`, `setFooter`, `setHeader`, `setStatus`).
   * In desktop, these calls are safe no-ops and do not affect tool logic.
   */
  | 'tui-widget'
  /**
   * Package hooks into terminal editor or input (`setEditorComponent`, `addAutocompleteProvider`, `onTerminalInput`).
   * In desktop, terminal editor integrations are no-oped.
   */
  | 'editor'
  /**
   * Package registers slash commands (`registerCommand`).
   * In desktop, commands are callable if invoked, but are not yet listed in the composer `/` menu.
   */
  | 'slash-command-unlisted'
  /**
   * Package calls `ctx.reload()` or `.reload()`.
   * In piwin, native in-process reload is unsupported; hot activation goes through
   * `SessionRuntimeReplacementEngine` instead.
   */
  | 'native-reload'
  /**
   * Package calls `ctx.ui.custom(...)` as an auxiliary or optional UI component.
   * If `ctx.ui.custom` is in the primary execution flow and cannot be skipped,
   * the tier becomes 'incompatible' with reason 'fatal-custom-tui'.
   */
  | 'tui-custom-ui';

/** 扩展命中降级特性时的运行时处理方式（如 `no-op` 空操作、`fallback-default` 回退默认渲染、`ignored` 忽略）。 */
/**
 * How piwin behaves when an extension hits a degraded feature.
 */
export type ExtensionDegradationBehavior =
  | 'no-op'
  | 'fallback-default'
  | 'ignored'
  | 'unlisted-menu'
  | 'managed-reload';

/** 扩展中检测到的单条降级项详情（含中英文徽章文案如“快捷键失效”、说明、处理方式及静态匹配到的 API 符号）。 */
/**
 * Structured details for one degradation detected in an extension.
 */
export type ExtensionDegradationItem = {
  /** The standard degradation tag. */
  tag: ExtensionDegradationTag;
  /** Short label suitable for badges (e.g. "快捷键失效", "渲染降级"). */
  labelZh: string;
  labelEn: string;
  /** Detailed explanation for the user on what degrades and what still works. */
  descriptionZh: string;
  descriptionEn: string;
  /** Concrete runtime behavior piwin applies to keep the agent stable. */
  behavior: ExtensionDegradationBehavior;
  /** Statically detected method names or AST symbols (e.g. `['ctx.ui.setHeader']`). */
  matchedSymbols?: string[];
};

/** 扩展被判为 `incompatible` 时的具体原因（如纯主题无 Agent 能力、核心流程强依赖终端弹窗或原始 TTY 模式）。 */
/**
 * Primary root cause when an extension is classified as `incompatible`.
 */
export type ExtensionIncompatibilityReason =
  /** Package defines no tools, hooks, providers, or dialogs (e.g. pure theme or CLI app). */
  | 'no-agent-capabilities'
  /** Core tool execution unconditionally blocks on `ctx.ui.custom()` or interactive TUI modal. */
  | 'fatal-custom-tui'
  /** Extension requires raw terminal TTY mode (`process.stdin.setRawMode`) or curses/blessed layout. */
  | 'requires-terminal-tty'
  /** Package is a standalone CLI binary or server, not an agent runtime extension module. */
  | 'cli-distribution-only'
  /** Package manifest is corrupted, entry file missing, or syntax parse failed. */
  | 'parse-error';

/** 桌面端弹窗与 CLI 终端均已桥接支持的标准交互对话框（`confirm` 确认、`select` 选择、`input` 输入、`notify` 通知）。 */
/**
 * Standard interactive dialog methods supported across Desktop prompt and CLI TTY.
 */
export type ExtensionSupportedDialog = 'confirm' | 'select' | 'input' | 'notify';

/** 静态扫描提取出的扩展可用 Agent 能力清单（如注册的工具、事件钩子、模型提供商、对话框与斜杠命令）。 */
/**
 * Fingerprint of usable Agent capabilities exposed by an extension.
 */
export type ExtensionCapabilities = {
  /** Statically detected tools registered via `pi.registerTool(...)`. */
  tools: string[];
  /** Lifecycle and event hooks registered via `pi.on(...)`. */
  hooks: string[];
  /** Model / auth providers registered via `pi.registerProvider(...)`. */
  providers?: string[];
  /** Interactive dialogs used via `ctx.ui.*` that piwin bridges. */
  dialogs?: ExtensionSupportedDialog[];
  /** Extension slash commands registered via `pi.registerCommand(...)`. */
  commands?: string[];
  /** Literal registered descriptions for command display/search; names remain authoritative. */
  commandDescriptions?: Record<string, string>;
};

/** 扩展静态兼容性扫描的置信度、扫描范围与诊断信息（如是否为压缩构建产物、扫描器版本与告警）。 */
/**
 * Confidence and scope metadata for compatibility analysis.
 */
export type ExtensionScanMetadata = {
  /**
   * Confidence level of the static assessment.
   * - `high`: AST traversal on unminified TypeScript/ESM source files.
   * - `medium`: Heuristic scan on unbundled code (potential false positives/negatives).
   * - `low`: Minified/single-line bundle or dynamic property access (`ui[method]`).
   */
  confidence: 'high' | 'medium' | 'low';
  /** True if the analysed file appears to be a bundled/minified dist file. */
  isMinifiedBundle: boolean;
  /** Depth of the analysis. */
  scanScope: 'manifest-only' | 'entry-only' | 'import-graph' | 'full-package';
  /** Version of the static scanner that generated this assessment. */
  scannerVersion: string;
  /** ISO-8601 timestamp when analysis was conducted. */
  scannedAt: string;
  /** Warnings or diagnostic messages collected during analysis. */
  diagnostics?: string[];
};

/** 单个扩展的完整兼容性评估报告，供扩展管理页展示降级提示与运行时准入判断。 */
/**
 * Full compatibility assessment document for an extension.
 */
export type ExtensionCompatibility = {
  /** Overall compatibility tier. */
  tier: ExtensionCompatibilityTier;
  /** Core capabilities that piwin's Agent Runtime can execute. */
  /** Populated when the static scanner can identify Agent capabilities. */
  capabilities?: ExtensionCapabilities;
  /** Active degradation notices when features fall back or are no-oped. */
  degradations?: ExtensionDegradationItem[];
  /** Fatal blocker reason if tier is 'incompatible'. */
  incompatibilityReason?: ExtensionIncompatibilityReason;
  /** Analysis provenance and confidence. */
  scan?: ExtensionScanMetadata;
};

/**
 * 判断扩展能否在 piwin 运行时加载执行。
 * `incompatible` 与 `unverified` 返回 `false`；`compatible` 返回 `true`；
 * `degraded` 若有能力清单则至少需包含一项工具、钩子、提供商或命令，否则默认放行。
 */
/**
 * Check whether an extension is eligible for execution in piwin.
 * Both 'compatible' and 'degraded' are eligible; 'incompatible' and 'unverified' require user action/review.
 */
export function isExtensionEligibleForRuntime(compat: ExtensionCompatibility): boolean {
  if (compat.tier === 'incompatible' || compat.tier === 'unverified') {
    return false;
  }
  if (compat.tier === 'compatible') {
    return true;
  }
  if (compat.capabilities === undefined) {
    return true;
  }
  return (
    compat.capabilities.tools.length > 0 ||
    compat.capabilities.hooks.length > 0 ||
    (compat.capabilities.providers?.length ?? 0) > 0 ||
    (compat.capabilities.commands?.length ?? 0) > 0
  );
}

/**
 * 判断扩展能否编入会话运行蓝图（Blueprint）：需已有兼容性评估报告且通过 {@link isExtensionEligibleForRuntime}。
 */
/** Compatible and safely degraded Agent extensions may enter a Blueprint. */
export function isExtensionBlueprintEligible(
  compatibility: ExtensionCompatibility | undefined,
): boolean {
  return compatibility !== undefined && isExtensionEligibleForRuntime(compatibility);
}
