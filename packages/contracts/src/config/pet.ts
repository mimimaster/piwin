/**
 * 桌面宠物（Pet）包与运行时动画状态定义（兼容 Codex 宠物包格式）。
 *
 * 包含标准精灵表（spritesheet）尺寸常量、动画状态（如 `idle`、`running`、`waiting`）对应的图集行号与有效帧数，
 * 以及宠物清单（`pet.json`）、运行时快照、本地导入预览/批量导入结果与远程商店查询结构。
 */
/** Codex-compatible pet package contracts. */
import type { SessionRunPhase } from '../host/host.js';

/** 由 Agent 运行状态驱动的宠物动画状态（如 `idle` 待机、`running` 工作中、`waiting` 等待审批）。 */
/** Animation state driven by agent runtime. */
export type PetAnimationState =
  'idle' | 'running' | 'waiting' | 'failed' | 'waving' | 'jumping' | 'review';

/** 标准 Codex 精灵表列数（8 列）。 */
/** Standard Codex spritesheet layout (8×9 cells of 192×208). */
export const PET_SPRITE_COLS = 8;
/** 标准 Codex 精灵表行数（9 行）。 */
export const PET_SPRITE_ROWS = 9;
/** 标准精灵表单个单元格像素宽度（192px）。 */
export const PET_CELL_WIDTH = 192;
/** 标准精灵表单个单元格像素高度（208px）。 */
export const PET_CELL_HEIGHT = 208;
/** 标准精灵表总宽度（1536px）。 */
export const PET_SHEET_WIDTH = PET_SPRITE_COLS * PET_CELL_WIDTH; // 1536
/** 标准精灵表总高度（1872px）。 */
export const PET_SHEET_HEIGHT = PET_SPRITE_ROWS * PET_CELL_HEIGHT; // 1872

/**
 * 8×9 标准图集中各动画状态对应的默认行索引；播放时按列递增（0..7）。
 */
/**
 * Default row index per animation state on an 8×9 atlas.
 * Column advances for frame animation (0..7).
 */
export const DEFAULT_PET_STATE_ROWS: Record<PetAnimationState, number> = {
  idle: 0,
  running: 1,
  waiting: 2,
  failed: 3,
  waving: 4,
  jumping: 5,
  review: 6,
};

/**
 * 标准 Codex 8 列图集每一行实际绘制的有效帧数；尾部透明留白格不得作为动画帧播放。
 */
/**
 * Populated frame counts for the standard Codex 8-column atlas rows.
 * Trailing cells are intentionally transparent and must not be played as frames.
 */
export const CODEX_PET_FRAME_COUNTS_BY_ROW: readonly number[] = [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8];

/** 宠物包 `pet.json` 清单结构，记录展示名称、精灵表相对路径（如 `spritesheet.webp`）及可选自定义网格与帧率。 */
export type PetManifest = {
  id: string;
  /** Gallery / UI title (Codex uses displayName). */
  displayName: string;
  description?: string;
  /** Relative path inside package; usually spritesheet.webp */
  spritesheetPath: string;
  version?: string;
  /** Optional overrides for atlas row per state. */
  stateRows?: Partial<Record<PetAnimationState, number>>;
  /** Frames per second for column stepping. Default 6. */
  fps?: number;
  /** Optional non-standard cell size (bundled pets may use smaller atlases). */
  cellWidth?: number;
  cellHeight?: number;
  cols?: number;
  rows?: number;
};

/** 宠物列表项摘要，包含来源、激活状态、校验是否通过及错误列表（如缺少精灵表文件）。 */
export type PetSummary = {
  id: string;
  displayName: string;
  description?: string;
  path: string;
  spritesheetAbsolutePath: string;
  /** Manifest metadata needed for small previews in desktop lists. */
  manifest?: PetManifest;
  source: PetSourceKind;
  active: boolean;
  valid: boolean;
  issues: string[];
};

/** 持久化的宠物偏好设置（当前激活的宠物 ID）。 */
export type PetPreference = {
  activePetId: string;
};

/**
 * 从 AgentEvent 流提取的原始活动信息，随宠物快照下发以驱动桌面端气泡文案（如 "Running read_file…"）。
 * Host 不做多语言翻译，只转发原始字段，由桌面端本地化层转换为中文或英文短语。
 */
/**
 * Raw activity info derived from the AgentEvent stream, carried alongside
 * the animation state so the desktop can render a localized text bubble
 * ("Running read_file…", "规划下一步", etc.) next to the pet.
 *
 * The host does NOT localize — it only forwards raw field values. The
 * desktop maps these to a human-readable phrase via its activity-string
 * layer (which already supports zh-CN / en).
 */
export type PetActivityInfo = {
  /** Name of the currently running tool, if any. */
  toolName?: string;
  /** Permission action string (e.g. "bash", "write"), if waiting for approval. */
  permissionAction?: string;
  /** Current run phase, if a run is active. */
  phase?: SessionRunPhase;
  /**
   * Short host-normalized work detail for the bubble (path, command, query).
   * Sourced from ToolPresentation.summary when a tool is active.
   */
  detail?: string;
  /**
   * Host-side action verb from ToolPresentation (e.g. "Read", "Ran command").
   * Desktop may localize; host does not.
   */
  actionVerb?: string;
};

/** 推送给客户端的宠物运行时渲染快照，汇总图集尺寸、当前动画状态与实时活动气泡信息。 */
export type PetRuntimeSnapshot = {
  petId: string;
  displayName: string;
  spritesheetAbsolutePath: string;
  state: PetAnimationState;
  fps: number;
  cellWidth: number;
  cellHeight: number;
  cols: number;
  rows: number;
  stateRows: Record<PetAnimationState, number>;
  /** Live activity info for the text bubble; absent when idle. */
  activity?: PetActivityInfo;
};

/** 宠物包来源类型：`bundled` 内置、`local` 本地导入、`codex-live` Codex 在线源、`registry` 远程商店。 */
/** Stable identifier for where a pet package came from. */
export type PetSourceKind = 'bundled' | 'local' | 'codex-live' | 'registry';

/** 扫描/列举阶段发现的宠物条目（仅含元数据，尚未下载完整资源包）。 */
/** A pet discovered by a provider during enumeration (no payload fetched). */
export type PetDiscoveredEntry = {
  petId: string;
  displayName: string;
  description?: string;
  version?: string;
  /** Manifest metadata retained so clients can render the package preview. */
  manifest?: PetManifest;
  source: PetSourceKind;
  /** Absolute path for local sources; URL for registry; empty for bundled. */
  location: string;
  /** True if the package is already installed locally and resolvable. */
  installed: boolean;
  /** Validation issues found during discovery (missing spritesheet, etc). */
  issues: string[];
};

/** 已完成解析、可直接交给渲染层加载的完整宠物包信息（含精灵表绝对路径与清单）。 */
/** A fully resolved, ready-to-render pet package. */
export type PetResolvedPackage = {
  petId: string;
  displayName: string;
  description?: string;
  version?: string;
  source: PetSourceKind;
  /** Absolute path to the package directory (or temp dir for registry staging). */
  packagePath: string;
  /** Absolute path to the spritesheet file. */
  spritesheetAbsolutePath: string;
  manifest: PetManifest;
};

/** 从任意来源安装宠物包后的结果记录。 */
/** Result of installing a pet from any source. */
export type PetInstallResult = {
  petId: string;
  source: PetSourceKind;
  path: string;
  /**
   * Remote origin when source is `registry` (e.g. `codexpethub.com`,
   * `codex-pets.net`) so the UI can show where the package came from.
   */
  registryLabel?: string;
};

/** 扫描用户所选本地目录时发现的单个候选宠物包。 */
/** One package candidate found while scanning a user-selected local directory. */
export type PetLocalImportCandidate = {
  /** Absolute package directory that can be passed to pet/install-local. */
  sourcePath: string;
  /** Missing when pet.json could not be parsed or validated. */
  petId?: string;
  /** Manifest display name, or the directory name for invalid packages. */
  displayName: string;
  description?: string;
  version?: string;
  valid: boolean;
  issues: string[];
};

/** 扫描单个本地宠物包目录或其父目录后的导入预览结果。 */
/** Result of scanning one local package directory or a directory of packages. */
export type PetLocalImportPreview = {
  sourcePath: string;
  candidates: PetLocalImportCandidate[];
};

/** 本地批量导入过程中单个失败包的错误条目。 */
/** One local package that failed during a batch import. */
export type PetLocalImportFailure = {
  sourcePath: string;
  error: string;
};

/** 本地多包批量导入的部分成功汇总结果（分别列出已安装与失败项）。 */
/** Partial-success result for a multi-package local import. */
export type PetLocalImportBatchResult = {
  installed: PetInstallResult[];
  failed: PetLocalImportFailure[];
};

/** 远程宠物商店浏览与搜索查询参数。 */
/** Query payload for the remote registry browse command. */
export type PetStoreQuery = {
  /** Search text; empty string lists all. */
  query: string;
  /** Optional source filter; default 'registry'. */
  source?: PetSourceKind;
};

/** 宠物商店搜索命中的单条结果，含本地安装状态及可选校验和/包体积。 */
/** One hit from a store query. */
export type PetStoreQueryResult = {
  petId: string;
  displayName: string;
  description?: string;
  version?: string;
  source: PetSourceKind;
  /** Registry URL or local path. */
  location: string;
  /** True if already installed under ~/.piwin/pets. */
  installed: boolean;
  /** SHA256 hex of the package tarball, if known by the registry. */
  sha256?: string;
  /** Package size in bytes, if known. */
  sizeBytes?: number;
};

/** 远程注册表目录中的单个宠物元数据条目（兼容 CodexPetHub 格式）。 */
/** A single entry in the remote registry catalog (CodexPetHub shape). */
export type PetRegistryEntry = {
  id: string;
  displayName: string;
  description?: string;
  version?: string;
  /** HTTPS URL to the package tarball (zip). */
  url: string;
  sha256: string;
  sizeBytes: number;
};
