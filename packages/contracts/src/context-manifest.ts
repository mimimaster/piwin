/**
 * @module context-manifest
 * 会话上下文与系统提示词清单类型（spec §8.6）。
 * 送入 Pi 运行时的指令文件和系统提示词都必须经由显式组装的 {@link ContextManifest} 传入，不依赖 Pi 自身的隐式默认扫描（SCR-16）。
 */
/** Context/system-prompt manifest contracts (spec §8.6). */

/** 指令或系统提示词文件的类型：`agents`（AGENTS.md）、`claude`（CLAUDE.md）、`system`（SYSTEM.md）或 `append-system`（APPEND_SYSTEM.md）。 */
export type ContextFileKind = 'agents' | 'claude' | 'system' | 'append-system';

/** 文件来源：`pi-native`（`~/.pi/agent` 全局目录）或 `project`（当前工作区目录）。 */
export type ContextFileSource = 'pi-native' | 'project';

/** 磁盘上已定位的单个指令或系统提示词文件（如项目根目录下的 `AGENTS.md`）。 */
/** A resolved instruction/system-prompt candidate on disk. */
export type ResolvedContextFile = {
  /** 文件类型（如 `agents`、`system`）。 */
  kind: ContextFileKind;
  /** 文件来源（全局 Pi 目录或当前项目）。 */
  source: ContextFileSource;
  /** 文件在宿主文件系统上的绝对路径。 */
  absolutePath: string;
};

/**
 * 单个会话的指令与系统提示词加载开关。
 * 所有送入 Pi 的上下文都按此策略组装为 {@link ContextManifest}，便于审计和控制来源。
 */
/**
 * Per-session policy for implicit instruction/system-prompt injection. All
 * context that Pi receives must flow through the compiled {@link ContextManifest};
 * adapters must not rely on Pi's invisible default context discovery (SCR-16).
 */
export type ContextPolicy = {
  /** Load Pi-native global instruction files (`~/.pi/agent/...`). */
  allowPiNativeInstructions: boolean;
  /** Load project `AGENTS.md` / `CLAUDE.md`. */
  allowProjectAgentsFiles: boolean;
  /** Load project `SYSTEM.md` / `APPEND_SYSTEM.md`. */
  allowProjectSystemPrompts: boolean;
};

/** 传给 Pi 加载器的显式上下文文件清单。 */
/** Explicit, compiled context inputs passed to the Pi loader. */
export type ContextManifest = {
  /** 按加载顺序排列的项目/全局代理规则文件列表（如 AGENTS.md / CLAUDE.md）。 */
  agentsFiles: ResolvedContextFile[];
  /** 覆盖默认系统提示词的文件（若存在）。 */
  systemPrompt?: ResolvedContextFile;
  /** 追加在系统提示词末尾的补充提示词文件（若存在）。 */
  appendSystemPrompt?: ResolvedContextFile;
};
