/**
 * 外部智能体插件清单（v1 旧版声明与 v2 可执行清单）的纯结构解析与校验。
 * 仅检查字段白名单、格式、路径安全性和体积上限；文件哈希校验、来源检查与平台匹配由安装器负责。
 */
import type {
  AgentPluginOutputDirectory,
  ExecutableAgentPluginManifest,
  LegacyAgentPluginManifest,
} from './agent-plugin.js';

/** 可执行插件产物允许的最大体积（32 MiB）。 */
export const AGENT_PLUGIN_MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;
const MANIFEST_KEYS = ['schemaVersion', 'id', 'name', 'version', 'minHostVersion', 'protocol', 'protocolVersion',
  'minHostProtocolVersion', 'platforms', 'verifiedCliVersions', 'helpUrl', 'sourceRevision', 'artifact',
  'compatibleRevisions', 'unversionedBindingCompatible', 'outputDirectories'];
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const DIGEST = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}
/** 校验外部智能体插件 ID：小写字母开头，仅含小写字母、数字和连字符（最长 64 字符，如 `'grok'`），且不能为保留名 `'pi'`。 */
export function isAgentPluginId(value: unknown): value is string {
  return typeof value === 'string' && value !== 'pi' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
}
function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch { return false; }
}
/** 校验字面相对路径（如 `'outputs/img.png'`）：长度 1..512，按 `/` 分段后禁止 `.`、`..`、反斜杠与特殊字符。 */
/** Literal filesystem-relative paths only; no URL decoding, backslashes or traversal aliases. */
export function isAgentPluginRelativePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    value.split('/').every((segment) => segment !== '.' && segment !== '..' && /^[a-zA-Z0-9._-]+$/.test(segment));
}
function parseOutputDirectory(value: unknown): AgentPluginOutputDirectory | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'base', 'relativePath', 'kind']) ||
      typeof value.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
      (value.base !== 'working-directory' && value.base !== 'user-home') ||
      (value.kind !== 'image' && value.kind !== 'video') || typeof value.relativePath !== 'string') return undefined;
  const expanded = value.relativePath.replaceAll('{backendSessionId}', 'native-session').replaceAll('{encodedWorkingDirectory}', 'encoded-cwd');
  if (expanded.includes('{') || !isAgentPluginRelativePath(expanded)) return undefined;
  return { id: value.id, base: value.base, relativePath: value.relativePath, kind: value.kind };
}

/**
 * 解析媒体输出目录声明列表（最多 16 项，ID 不可重复），并检查路径模板占位符（如 `{backendSessionId}`）的安全性。
 * 所有后端声明共用此校验，确保下载式插件与扩展内嵌后端以相同规则解析媒体目录。
 */
/**
 * Bounded, duplicate-free output directory list.
 *
 * Shared by every backend declaration schema so a downloaded adapter manifest
 * and an extension-embedded session backend resolve media roots identically.
 */
export function parseOutputDirectories(
  value: unknown,
): readonly AgentPluginOutputDirectory[] | undefined {
  if (!Array.isArray(value) || value.length > 16) return undefined;
  const directories: AgentPluginOutputDirectory[] = [];
  for (const entry of value) {
    const directory = parseOutputDirectory(entry);
    if (!directory || directories.some((existing) => existing.id === directory.id)) return undefined;
    directories.push(directory);
  }
  return directories;
}

const LEGACY_KEYS = ['schemaVersion', 'id', 'name', 'version', 'minHostVersion', 'protocol', 'recipe', 'platforms', 'verifiedCliVersions', 'helpUrl'];

/** 解析 v1 旧版插件清单（如旧版 Grok 声明）：仅用于识别并引导用户迁移，不含可执行产物、不能启动。 */
/** v1 is identifiable for an explicit migration offer. It has no artifact and cannot be launched. */
export function parseLegacyAgentPluginManifest(value: unknown): LegacyAgentPluginManifest | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, LEGACY_KEYS) || value.schemaVersion !== 1 ||
      value.id !== 'grok' || value.minHostVersion !== '0.0.0' || value.protocol !== 'acp' || value.recipe !== 'grok-stdio-v1' ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      typeof value.version !== 'string' || !VERSION.test(value.version) || !isHttpsUrl(value.helpUrl) ||
      !Array.isArray(value.platforms) || value.platforms.length === 0 ||
      !value.platforms.every((platform) => platform === 'darwin' || platform === 'win32' || platform === 'linux') ||
      !Array.isArray(value.verifiedCliVersions) ||
      !value.verifiedCliVersions.every((version) => typeof version === 'string' && VERSION.test(version))) return undefined;
  return {
    schemaVersion: 1, id: 'grok', name: value.name, version: value.version, minHostVersion: '0.0.0',
    protocol: 'acp', recipe: 'grok-stdio-v1',
    platforms: value.platforms as LegacyAgentPluginManifest['platforms'],
    verifiedCliVersions: value.verifiedCliVersions as string[], helpUrl: value.helpUrl,
  };
}

/**
 * 解析并校验 v2 可执行智能体插件清单（仅做结构校验，不执行网络或文件 I/O）；
 * 校验通过后按固定字段顺序返回对象，数组保持原声明顺序。
 */
/** Structural validation only: I/O digest/source/Host/platform checks belong to the installer. */
export function parseExecutableAgentPluginManifest(value: unknown): ExecutableAgentPluginManifest | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, MANIFEST_KEYS) || value.schemaVersion !== 2 ||
      !isAgentPluginId(value.id) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120 ||
      typeof value.version !== 'string' || !VERSION.test(value.version) ||
      typeof value.minHostVersion !== 'string' || !VERSION.test(value.minHostVersion) ||
      value.protocol !== 'piwin-agent-stdio' || value.protocolVersion !== 1 ||
      !Number.isSafeInteger(value.minHostProtocolVersion) || typeof value.minHostProtocolVersion !== 'number' || value.minHostProtocolVersion < 1 ||
      !isHttpsUrl(value.helpUrl) || typeof value.sourceRevision !== 'string' || !/^[a-f0-9]{40}$/.test(value.sourceRevision) ||
      !Array.isArray(value.platforms) || value.platforms.length === 0 || value.platforms.length > 3 ||
      !value.platforms.every((platform) => platform === 'darwin' || platform === 'win32' || platform === 'linux') ||
      new Set(value.platforms).size !== value.platforms.length ||
      !Array.isArray(value.verifiedCliVersions) || value.verifiedCliVersions.length > 100 ||
      !value.verifiedCliVersions.every((version) => typeof version === 'string' && VERSION.test(version)) ||
      !Array.isArray(value.compatibleRevisions) || value.compatibleRevisions.length > 100 ||
      !value.compatibleRevisions.every((revision) => typeof revision === 'string' && DIGEST.test(revision)) ||
      typeof value.unversionedBindingCompatible !== 'boolean' ||
      !isRecord(value.artifact) || !hasOnlyKeys(value.artifact, ['format', 'entrypoint', 'url', 'sha256', 'byteSize'])) return undefined;
  const artifact = value.artifact;
  if (artifact.format !== 'node-esm' || artifact.entrypoint !== 'agent.mjs' || !isHttpsUrl(artifact.url) ||
      typeof artifact.sha256 !== 'string' || !DIGEST.test(artifact.sha256) ||
      typeof artifact.byteSize !== 'number' || !Number.isSafeInteger(artifact.byteSize) ||
      artifact.byteSize < 1 || artifact.byteSize > AGENT_PLUGIN_MAX_ARTIFACT_BYTES) return undefined;
  const outputDirectories = parseOutputDirectories(value.outputDirectories);
  if (outputDirectories === undefined) return undefined;
  // Canonical field order binds the complete declaration; arrays keep their declared order.
  return {
    schemaVersion: 2, id: value.id, name: value.name, version: value.version, minHostVersion: value.minHostVersion,
    protocol: 'piwin-agent-stdio', protocolVersion: 1, minHostProtocolVersion: value.minHostProtocolVersion,
    platforms: value.platforms as ExecutableAgentPluginManifest['platforms'],
    verifiedCliVersions: value.verifiedCliVersions as string[], helpUrl: value.helpUrl,
    sourceRevision: value.sourceRevision,
    artifact: { format: 'node-esm', entrypoint: 'agent.mjs', url: artifact.url, sha256: artifact.sha256, byteSize: artifact.byteSize },
    compatibleRevisions: value.compatibleRevisions as string[], unversionedBindingCompatible: value.unversionedBindingCompatible,
    outputDirectories,
  };
}
