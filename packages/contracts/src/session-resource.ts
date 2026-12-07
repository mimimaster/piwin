/**
 * 单会话的输入来源与输出产物（Sources/Outputs）清单定义与汇总函数（Summary P2）。
 *
 * 仅从 transcript 已保存的结构化字段（附件、选中的 Skill、搜索/知识库工具结果、工作区文件写入记录）提取资源，
 * 不会从消息正文中猜测，也不会扫描本地磁盘。
 * 同一个文件路径可以以不同来源（`provenance`）同时出现在 `input` 和 `output` 中（如先读入再修改写入）。
 *
 * Per-session Sources/Outputs projection (Summary P2).
 *
 * Identities come from owning domains already on the transcript — attachments,
 * explicit skill selection, structured search/knowledge tool results, and
 * workspace-write records. Never inferred from message prose or a filesystem
 * crawl. A path may appear twice (input and output) with distinct provenance.
 */

import type { PromptContextRef } from './side-chat.js';
import type { SessionToolCardView, SessionTranscriptMessage } from './session-transcript.js';

/** 资源在会话中的方向：`input` 表示输入来源，`output` 表示产出物。 */
export type SessionResourceRole = 'input' | 'output';

/** 资源类别（如 `attachment` 附件、`skill` 技能、`search-hit` 搜索结果、`file` 工作区文件），用于决定图标、分组与点击行为。 */
export type SessionResourceKind =
  | 'attachment'
  | 'skill'
  | 'search-hit'
  | 'knowledge'
  | 'file'
  | 'media';

/** 资源可用性状态：`available` 可访问、`missing` 已缺失、`unknown` 未检查。 */
export type SessionResourceAvailability = 'available' | 'missing' | 'unknown';

/** 资源的具体来源（如 `prompt-attachment` 用户上传、`web-search-hit` 网页搜索、`workspace-write` 文件写入）。 */
export type SessionResourceProvenance =
  | 'prompt-attachment'
  | 'prompt-skill'
  | 'prompt-context'
  | 'web-search-hit'
  | 'legacy-search-citation'
  | 'knowledge-citation'
  | 'workspace-write'
  | 'generated-media';

/** 单条会话资源记录，供侧栏 Summary 展示与跳转定位。 */
export type SessionResource = {
  id: string;
  sessionId: string;
  /**
   * 关联的消息 ID；对于未绑定到特定消息行的会话级媒体库资产则缺省。
   *
   * Absent for session-scoped vault identities that never landed on a row.
   */
  messageId?: string;
  role: SessionResourceRole;
  kind: SessionResourceKind;
  title: string;
  /**
   * 可安全展示的目标标识：已剥离 query/hash 的 URL、相对路径、Skill ID 或 `media:<id>`。
   *
   * Display-safe target: sanitized URL, relative path, skill id, or media id.
   */
  target?: string;
  availability: SessionResourceAvailability;
  provenance: SessionResourceProvenance;
};

/** 会话级生成媒体资产引用（如会话内生成的图片），用于合并进资源列表。 */
export type SessionGeneratedMediaRef = {
  assetId: string;
  title?: string;
};

/** 查询会话资源列表的返回数据。 */
export type SessionResourcesData = {
  sessionId: string;
  resources: SessionResource[];
};

/**
 * 单次从 transcript 存储读取的尾部消息窗口大小上限；Host 可继续向前翻页。
 *
 * One transcript-store tail page (store cap). Host may walk older pages.
 */
export const SESSION_RESOURCE_MESSAGE_WINDOW = 100;

/**
 * 向前翻页的最大安全页数（20 页），防止超大历史会话在汇总资源时全量扫描。
 *
 * Safety cap on tail pages so a huge session cannot stream the whole path.
 */
export const SESSION_RESOURCE_MAX_PAGES = 20;

/**
 * 最终结果保留的资源条数上限（40 条，保留最新的尾部记录），避免 Summary 面板内容过多。
 *
 * Hard cap on the projected list so Summary never dumps a whole transcript.
 */
export const SESSION_RESOURCES_MAX = 40;

const SEARCH_HITS_PER_CALL = 8;
const WRITES_PER_MESSAGE = 12;

/**
 * 将资源目标清理为可安全展示的字符串：对 `http(s)` URL 去掉查询参数与锚点（如 `https://a.com/p?token=xxx#h` → `https://a.com/p`），
 * 其他值仅去除首尾空白。
 *
 * Strip query/hash from http(s) URLs so chrome never shows tokens. Other
 * values pass through trimmed.
 */
export function displayResourceTarget(value: string): string {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const cut = trimmed.search(/[?#]/);
    return cut < 0 ? trimmed : trimmed.slice(0, cut);
  }
  return trimmed;
}

function lastPathSegment(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = normalized.lastIndexOf('/');
  return slash < 0 ? normalized : normalized.slice(slash + 1);
}

function fileTitle(path: string): string {
  const segment = lastPathSegment(path);
  return segment.length > 0 ? segment : path;
}

function fileTarget(path: string): string | undefined {
  const trimmed = path.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function readWebSearchHits(output: string): ReadonlyArray<{ title: string; url: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output) as unknown;
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || !('hits' in parsed)) return [];
  const hits = (parsed as { hits: unknown }).hits;
  if (!Array.isArray(hits)) return [];
  const collected: Array<{ title: string; url: string }> = [];
  for (const hit of hits) {
    if (!hit || typeof hit !== 'object') continue;
    const record = hit as { title?: unknown; url?: unknown };
    const url = typeof record.url === 'string' ? displayResourceTarget(record.url) : '';
    if (!/^https?:\/\//i.test(url)) continue;
    const title =
      typeof record.title === 'string' && record.title.trim().length > 0
        ? record.title.trim()
        : url;
    collected.push({ title, url });
    if (collected.length >= SEARCH_HITS_PER_CALL) break;
  }
  return collected;
}

function pushResource(resources: SessionResource[], resource: SessionResource): void {
  resources.push(resource);
}

function projectAttachments(
  sessionId: string,
  message: SessionTranscriptMessage,
  resources: SessionResource[],
): void {
  const attachments = message.attachments;
  if (!attachments) return;
  for (const attachment of attachments) {
    const generated = attachment.source === 'generated';
    pushResource(resources, {
      id: generated ? `gen:${message.id}:${attachment.id}` : `att:${message.id}:${attachment.id}`,
      sessionId,
      messageId: message.id,
      role: generated ? 'output' : 'input',
      kind: generated ? 'media' : 'attachment',
      title: attachment.name?.trim() || attachment.id,
      target: `media:${attachment.id}`,
      availability: 'available',
      provenance: generated ? 'generated-media' : 'prompt-attachment',
    });
  }
}

function projectContextRefs(
  sessionId: string,
  message: SessionTranscriptMessage,
  resources: SessionResource[],
): void {
  const refs = message.contextRefs;
  if (!refs) return;
  refs.forEach((ref, index) => {
    const projected = contextRefResource(sessionId, message.id, ref, index);
    if (projected) pushResource(resources, projected);
  });
}

function contextRefResource(
  sessionId: string,
  messageId: string,
  ref: PromptContextRef,
  index: number,
): SessionResource | null {
  if (ref.kind !== 'file' && ref.kind !== 'folder' && ref.kind !== 'selection') {
    return null;
  }
  const relativePath = ref.relativePath?.trim();
  if (!relativePath) return null;
  const target = fileTarget(relativePath);
  return {
    id: `ctx:${messageId}:${String(index)}`,
    sessionId,
    messageId,
    role: 'input',
    kind: 'file',
    title: ref.label.trim() || fileTitle(relativePath),
    ...(target === undefined ? {} : { target }),
    availability: 'unknown',
    provenance: 'prompt-context',
  };
}

function projectSkill(
  sessionId: string,
  message: SessionTranscriptMessage,
  resources: SessionResource[],
): void {
  const skillId = message.skillId?.trim();
  if (!skillId) return;
  pushResource(resources, {
    id: `skill:${message.id}:${skillId}`,
    sessionId,
    messageId: message.id,
    role: 'input',
    kind: 'skill',
    title: skillId,
    target: skillId,
    availability: 'available',
    provenance: 'prompt-skill',
  });
}

function projectLegacyCitations(
  sessionId: string,
  message: SessionTranscriptMessage,
  resources: SessionResource[],
): void {
  const citations = message.searchEvidence?.citations;
  if (!citations) return;
  citations.forEach((citation, index) => {
    if (index >= SEARCH_HITS_PER_CALL) return;
    const url = displayResourceTarget(citation.url);
    if (!/^https?:\/\//i.test(url)) return;
    pushResource(resources, {
      id: `cite:${message.id}:${String(index)}`,
      sessionId,
      messageId: message.id,
      role: 'input',
      kind: 'search-hit',
      title: citation.title.trim() || url,
      target: url,
      availability: 'available',
      provenance: 'legacy-search-citation',
    });
  });
}

function projectToolCard(
  sessionId: string,
  message: SessionTranscriptMessage,
  tool: SessionToolCardView,
  resources: SessionResource[],
): void {
  if (tool.toolName === 'web_search') {
    readWebSearchHits(tool.output).forEach((hit, index) => {
      pushResource(resources, {
        id: `search:${message.id}:${tool.toolCallId}:${String(index)}`,
        sessionId,
        messageId: message.id,
        role: 'input',
        kind: 'search-hit',
        title: hit.title,
        target: hit.url,
        availability: 'available',
        provenance: 'web-search-hit',
      });
    });
  }
  const citations = tool.presentation?.knowledge?.citations;
  if (!citations) return;
  for (const citation of citations) {
    const target = citation.noteId ?? citation.relativePath;
    pushResource(resources, {
      id: `knowledge:${message.id}:${tool.toolCallId}:${String(citation.ref)}`,
      sessionId,
      messageId: message.id,
      role: 'input',
      kind: 'knowledge',
      title: citation.title.trim() || citation.baseName,
      ...(target === undefined ? {} : { target }),
      availability: 'available',
      provenance: 'knowledge-citation',
    });
  }
}

function projectWorkspaceWrites(
  sessionId: string,
  message: SessionTranscriptMessage,
  resources: SessionResource[],
): void {
  const files = message.workspaceWrites?.files;
  if (!files) return;
  files.slice(0, WRITES_PER_MESSAGE).forEach((path, index) => {
    const trimmed = path.trim();
    if (trimmed.length === 0) return;
    const target = fileTarget(trimmed);
    pushResource(resources, {
      id: `write:${message.id}:${String(index)}`,
      sessionId,
      messageId: message.id,
      role: 'output',
      kind: 'file',
      title: fileTitle(trimmed),
      ...(target === undefined ? {} : { target }),
      availability: 'unknown',
      provenance: 'workspace-write',
    });
  });
}

/**
 * 从按时间正序排列的活跃路径消息窗口中提取会话的输入来源与输出产物。
 * 只读取结构化字段（如附件、工具卡片、文件写入记录），不从正文推测，并按 `SESSION_RESOURCES_MAX` 保留最新的条目。
 *
 * Project Sources/Outputs from a chronological active-path window.
 * Does not invent identities from message text.
 */
export function projectSessionResources(
  sessionId: string,
  messages: readonly SessionTranscriptMessage[],
): SessionResource[] {
  const resources: SessionResource[] = [];
  for (const message of messages) {
    projectAttachments(sessionId, message, resources);
    projectSkill(sessionId, message, resources);
    projectContextRefs(sessionId, message, resources);
    projectLegacyCitations(sessionId, message, resources);
    if (message.tools) {
      for (const tool of message.tools) {
        projectToolCard(sessionId, message, tool, resources);
      }
    }
    projectWorkspaceWrites(sessionId, message, resources);
  }
  return capSessionResources(resources);
}

function mediaAssetId(resource: SessionResource): string | undefined {
  if (resource.target?.startsWith('media:')) return resource.target.slice('media:'.length);
  return undefined;
}

function capSessionResources(resources: SessionResource[]): SessionResource[] {
  if (resources.length <= SESSION_RESOURCES_MAX) return resources;
  return resources.slice(resources.length - SESSION_RESOURCES_MAX);
}

/**
 * 将会话级生成媒体资产合并进资源列表，按 `media:<assetId>` 去重避免与消息附件重复，
 * 并保持最终总数不超过 `SESSION_RESOURCES_MAX`。
 *
 * Fold session-scoped generated vault assets into the projection. Assets
 * already present as transcript attachments are not duplicated.
 */
export function mergeGeneratedMediaResources(
  sessionId: string,
  resources: readonly SessionResource[],
  generated: readonly SessionGeneratedMediaRef[],
): SessionResource[] {
  const seen = new Set(
    resources
      .map(mediaAssetId)
      .filter((assetId): assetId is string => assetId !== undefined),
  );
  const extra: SessionResource[] = [];
  for (const item of generated) {
    const assetId = item.assetId.trim();
    if (assetId.length === 0 || seen.has(assetId)) continue;
    seen.add(assetId);
    extra.push({
      id: `gen:${assetId}`,
      sessionId,
      role: 'output',
      kind: 'media',
      title: item.title?.trim() || assetId,
      target: `media:${assetId}`,
      availability: 'available',
      provenance: 'generated-media',
    });
  }
  return capSessionResources([...resources, ...extra]);
}
