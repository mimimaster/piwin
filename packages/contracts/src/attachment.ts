/**
 * 附件分类与 MIME 类型推断工具，供桌面端文件选择器、Media 服务与 Host 共用。
 */
/** Shared attachment classification used by Desktop, Media and Host layers. */

/** 附件大类：`image`（如 PNG/WebP）、`text`（如代码/Markdown/JSON）、`document`（如 PDF）。 */
export type AttachmentContentKind = 'image' | 'text' | 'document';

export const ATTACHMENT_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
] as const;

export const ATTACHMENT_DOCUMENT_MIME_TYPES = ['application/pdf'] as const;

export const ATTACHMENT_TEXT_MIME_TYPES = [
  'application/json',
  'application/javascript',
  'application/ld+json',
  'application/sql',
  'application/toml',
  'application/typescript',
  'application/xml',
  'application/x-sh',
  'application/x-yaml',
  'application/yaml',
  'image/svg+xml',
  'text/css',
  'text/csv',
  'text/html',
  'text/javascript',
  'text/markdown',
  'text/plain',
  'text/tab-separated-values',
  'text/xml',
] as const;

const TEXT_MIME_TYPES = new Set<string>(ATTACHMENT_TEXT_MIME_TYPES);

/** Built-in P0/P1 allowlist for a new Piwin installation. */
export const DEFAULT_ATTACHMENT_ALLOWED_MIME_TYPES = [
  ...ATTACHMENT_IMAGE_MIME_TYPES.filter((mimeType) => mimeType !== 'image/jpg'),
  ...ATTACHMENT_DOCUMENT_MIME_TYPES,
  'text/*',
  ...ATTACHMENT_TEXT_MIME_TYPES.filter((mimeType) => !mimeType.startsWith('text/')),
] as const;

const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  '.c': 'text/x-c',
  '.cc': 'text/x-c++',
  '.cpp': 'text/x-c++',
  '.cs': 'text/x-csharp',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.diff': 'text/x-diff',
  '.gif': 'image/gif',
  '.go': 'text/x-go',
  '.h': 'text/x-c',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.hpp': 'text/x-c++',
  '.html': 'text/html',
  '.java': 'text/x-java-source',
  '.js': 'application/javascript',
  '.jsx': 'application/javascript',
  '.json': 'application/json',
  '.kt': 'text/x-kotlin',
  '.kts': 'text/x-kotlin',
  '.less': 'text/css',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.mjs': 'application/javascript',
  '.patch': 'text/x-diff',
  '.pdf': 'application/pdf',
  '.php': 'text/x-php',
  '.pl': 'text/x-perl',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.py': 'text/x-python',
  '.rb': 'text/x-ruby',
  '.rs': 'text/x-rust',
  '.scss': 'text/css',
  '.sh': 'application/x-sh',
  '.sql': 'application/sql',
  '.svg': 'image/svg+xml',
  '.swift': 'text/x-swift',
  '.toml': 'application/toml',
  '.ts': 'application/typescript',
  '.tsx': 'application/typescript',
  '.txt': 'text/plain',
  '.vue': 'text/html',
  '.webp': 'image/webp',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.zsh': 'application/x-sh',
};

export const ATTACHMENT_FILE_ACCEPT = [
  ...ATTACHMENT_IMAGE_MIME_TYPES,
  ...ATTACHMENT_DOCUMENT_MIME_TYPES,
  ...ATTACHMENT_TEXT_MIME_TYPES,
  'text/*',
  ...Object.keys(EXTENSION_TO_MIME),
].join(',');

/** 按 MIME 类型归类附件大类；SVG（`image/svg+xml`）归入 `text` 按源码处理，不支持的类型返回 `null`。 */
export function contentKindForMimeType(mimeType: string): AttachmentContentKind | null {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized === 'image/svg+xml' || normalized.startsWith('text/')) {
    return 'text';
  }
  if ((ATTACHMENT_IMAGE_MIME_TYPES as readonly string[]).includes(normalized)) {
    return 'image';
  }
  if (TEXT_MIME_TYPES.has(normalized) || normalized.endsWith('+json')) {
    return 'text';
  }
  if ((ATTACHMENT_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalized)) {
    return 'document';
  }
  return null;
}

/** 判断给定 MIME 类型（如 `'image/png'`、`'text/markdown'`）是否在允许上传和读取的白名单内。 */
export function isSupportedAttachmentMimeType(mimeType: string): boolean {
  return contentKindForMimeType(mimeType) !== null;
}

/**
 * Infer a safe, supported MIME type from browser metadata, filename and magic
 * bytes. Browser-provided MIME values are hints only.
 */
export function inferAttachmentMimeType(
  fileName: string,
  declaredMimeType?: string,
  headerBytes?: Uint8Array,
): string | null {
  const declared = declaredMimeType?.trim().toLowerCase() ?? '';
  if (isSupportedAttachmentMimeType(declared)) {
    return declared === 'image/jpg' ? 'image/jpeg' : declared;
  }

  if (headerBytes && headerBytes.byteLength >= 5) {
    if (
      headerBytes[0] === 0x89 &&
      headerBytes[1] === 0x50 &&
      headerBytes[2] === 0x4e &&
      headerBytes[3] === 0x47
    ) {
      return 'image/png';
    }
    if (headerBytes[0] === 0xff && headerBytes[1] === 0xd8 && headerBytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      headerBytes[0] === 0x47 &&
      headerBytes[1] === 0x49 &&
      headerBytes[2] === 0x46 &&
      headerBytes[3] === 0x38
    ) {
      return 'image/gif';
    }
    if (
      headerBytes.byteLength >= 12 &&
      headerBytes[0] === 0x52 &&
      headerBytes[1] === 0x49 &&
      headerBytes[2] === 0x46 &&
      headerBytes[3] === 0x46 &&
      headerBytes[8] === 0x57 &&
      headerBytes[9] === 0x45 &&
      headerBytes[10] === 0x42 &&
      headerBytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (
      headerBytes.byteLength >= 12 &&
      headerBytes[4] === 0x66 &&
      headerBytes[5] === 0x74 &&
      headerBytes[6] === 0x79 &&
      headerBytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(
        headerBytes[8]!,
        headerBytes[9]!,
        headerBytes[10]!,
        headerBytes[11]!,
      );
      if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') {
        return 'image/heic';
      }
      if (brand === 'mif1' || brand === 'msf1') {
        return 'image/heif';
      }
    }
    if (
      headerBytes[0] === 0x25 &&
      headerBytes[1] === 0x50 &&
      headerBytes[2] === 0x44 &&
      headerBytes[3] === 0x46 &&
      headerBytes[4] === 0x2d
    ) {
      return 'application/pdf';
    }
  }

  const extension = fileExtension(fileName);
  const extensionMimeType = EXTENSION_TO_MIME[extension];
  if (extensionMimeType) {
    return extensionMimeType;
  }
  const normalizedFileName = fileName.trim().replaceAll('\\', '/');
  const baseName = normalizedFileName.slice(normalizedFileName.lastIndexOf('/') + 1).toLowerCase();
  return ['dockerfile', 'makefile', 'license', 'readme', '.env.example'].includes(baseName)
    ? 'text/plain'
    : null;
}

/** 提取小写文件扩展名（含点号，如 `'.ts'`）；无扩展名或纯隐藏文件（如 `'.gitignore'`）返回空字符串。 */
export function fileExtension(fileName: string): string {
  const normalized = fileName.trim().toLowerCase();
  const lastSlash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  const baseName = normalized.slice(lastSlash + 1);
  const dot = baseName.lastIndexOf('.');
  return dot > 0 ? baseName.slice(dot) : '';
}

/** 结合文件名、浏览器声明的 MIME 和文件头魔数，判断附件所属大类（如 `image` / `text` / `document`）。 */
export function attachmentContentKindForFile(
  fileName: string,
  declaredMimeType?: string,
  headerBytes?: Uint8Array,
): AttachmentContentKind | null {
  const mimeType = inferAttachmentMimeType(fileName, declaredMimeType, headerBytes);
  return mimeType ? contentKindForMimeType(mimeType) : null;
}

/** 从本地路径（支持 `/` 和 `\`）提取附件文件名（如 `'/a/b/demo.png'` → `'demo.png'`）；路径为空时回退为 `'attachment'`。 */
export function attachmentNameFromPath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1) || 'attachment';
}
