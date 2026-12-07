/**
 * Host 文件选择器新建目录/文件的参数、错误码与名称校验。
 * 专用于用户在客户端文件选择器中手动新建（不用于 Agent 工具写文件），
 * 并按目标 Host 操作系统路径规则校验单层名称是否合法。
 */
import type { HostPathStyle } from './host-platform.js';

/**
 * 用户在 Host 文件选择器中新建单个文件或目录的请求入参（不用于 Agent 工具写入）。
 * User-initiated creation in the Host file picker, never an agent tool write.
 */
export type HostCreateEntryInput = {
  parentPath: string;
  name: string;
  kind: 'directory' | 'file';
};

/** 新建 Host 文件或目录失败时返回的错误码（如 `host-entry-already-exists` 重名、`host-entry-permission-denied` 无权限）。 */
export type HostEntryProblemCode =
  | 'host-entry-invalid-name'
  | 'host-entry-already-exists'
  | 'host-entry-permission-denied'
  | 'host-entry-not-directory'
  | 'host-entry-create-failed';

/**
 * 校验名称是否为合法的单层文件名/目录名：拒绝路径分隔符（`/`、`\`）、控制字符、`.`/`..`，
 * 在 Windows 风格下还会拒绝保留设备名（如 `CON`、`NUL`）及末尾点或空格。
 * 校验规则由目标 Host 的 `HostPathStyle` 决定，与客户端所在系统无关。
 *
 * Only a single child name is allowed, irrespective of the client's OS.
 */
export function isValidHostEntryName(name: unknown, style: HostPathStyle): name is string {
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 255) return false;
  if (name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name)) return false;
  if (style === 'windows') {
    if (/[<>:"|?*]/.test(name) || /[. ]$/.test(name)) return false;
    if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) return false;
  }
  return true;
}
