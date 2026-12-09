/**
 * Host 宿主机的操作系统与路径风格定义。
 * 客户端（Desktop / CLI / Mobile）处理本地或远程 Host 路径时，需以 Host 实际平台为准，
 * 不能用客户端自身的 `process.platform` 替代（如 macOS 客户端连接 Windows Host）。
 *
 * Host machine OS facts. Shells must follow these, never process.platform
 * of the client, when talking about Host filesystem paths.
 */

/** Host 操作系统类型（如 `darwin` 表示 macOS，`win32` 表示 Windows）。 */
export type HostOsFamily = 'darwin' | 'linux' | 'win32' | 'other';

/** Host 文件系统路径风格（`posix` 用 `/` 分隔，`windows` 用 `\` 和盘符）。 */
export type HostPathStyle = 'posix' | 'windows';

/** 将 Node.js `process.platform`（如 `'darwin'`、`'freebsd'`）转为 `HostOsFamily`。 */
export function hostOsFamilyFromNodePlatform(platform: string): HostOsFamily {
  if (platform === 'darwin' || platform === 'linux' || platform === 'win32') {
    return platform;
  }
  return 'other';
}

/** 根据 `HostOsFamily` 返回对应的路径风格（仅 `win32` 返回 `windows`，其余返回 `posix`）。 */
export function hostPathStyleFromOsFamily(family: HostOsFamily): HostPathStyle {
  return family === 'win32' ? 'windows' : 'posix';
}

/**
 * 返回远程客户端提示输入 Host 工作区路径时的示例文本（如 `C:\Users\you\project` 或 `/Users/you/project`）。
 * Placeholder shown when a remote shell asks for a Host workspace path.
 */
export function hostWorkspacePathExample(family: HostOsFamily): string {
  switch (family) {
    case 'win32':
      return 'C:\\Users\\you\\project';
    case 'darwin':
      return '/Users/you/project';
    default:
      return '/home/you/project';
  }
}

/** 按指定路径风格判断字符串是否为绝对路径（如 Windows 的 `C:\foo`、`\\server\share`，POSIX 的 `/home/foo`）。 */
export function looksLikeHostAbsolutePath(value: string, style: HostPathStyle): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (style === 'windows') {
    return /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\');
  }
  return trimmed.startsWith('/');
}

/**
 * Host 上的单个目录或文件项，供客户端目录选择器展示（如 `{ name: 'src', kind: 'directory', path: '/app/src' }`）。
 * One directory (or file) on the Host, for the shell folder picker.
 */
export type HostDirEntry = {
  name: string;
  kind: 'directory' | 'file';
  /** Host 端绝对路径。Absolute Host path. */
  path: string;
};

/**
 * 目录选择器中展示的 Host 根目录或挂载卷快捷入口（如 macOS 的 `/`、Windows 的 `C:\`）。
 * A Host filesystem root or mounted volume shown in directory pickers.
 */
export type HostLocation = {
  name: string;
  path: string;
};

/**
 * `host/list-dir` 命令的返回数据，包含当前目录内容及上级/主目录路径。
 * Response for `host/list-dir`.
 */
export type HostListDirData = {
  path: string;
  parentPath: string | null;
  homePath: string;
  entries: HostDirEntry[];
  /** 列举 Host 主目录时附带的根路径/磁盘卷列表；旧版 Host 可能不返回。Included when listing Host home; older Hosts may omit it. */
  locations?: HostLocation[];
};
