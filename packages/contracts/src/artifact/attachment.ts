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

export const ATTACHMENT_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  // Office & rich documents
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/rtf',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'application/vnd.apple.pages',
  'application/vnd.apple.numbers',
  'application/vnd.apple.keynote',
  'application/epub+zip',
  // Archives & packages
  'application/zip',
  'application/x-zip-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-gzip',
  'application/x-bzip2',
  'application/x-xz',
  'application/x-7z-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed',
  // Audio & video files
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  // Structured binary data & non-vision raster formats
  'application/vnd.sqlite3',
  'application/x-sqlite3',
  'application/vnd.apache.parquet',
  'application/avro',
  'application/vnd.msgpack',
  'image/bmp',
  'image/tiff',
  'image/x-icon',
  'image/avif',
] as const;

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
  '.7z': 'application/x-7z-compressed',
  '.aac': 'audio/aac',
  '.astro': 'text/html',
  '.avif': 'image/avif',
  '.avro': 'application/avro',
  '.bat': 'text/plain',
  '.bmp': 'image/bmp',
  '.bz2': 'application/x-bzip2',
  '.c': 'text/x-c',
  '.cc': 'text/x-c++',
  '.cfg': 'text/plain',
  '.conf': 'text/plain',
  '.cpp': 'text/x-c++',
  '.cs': 'text/x-csharp',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.dart': 'text/plain',
  '.db': 'application/vnd.sqlite3',
  '.diff': 'text/x-diff',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.epub': 'application/epub+zip',
  '.ex': 'text/plain',
  '.exs': 'text/plain',
  '.fish': 'application/x-sh',
  '.flac': 'audio/flac',
  '.gif': 'image/gif',
  '.go': 'text/x-go',
  '.gql': 'text/plain',
  '.graphql': 'text/plain',
  '.gz': 'application/gzip',
  '.h': 'text/x-c',
  '.hcl': 'text/plain',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.hpp': 'text/x-c++',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.ini': 'text/plain',
  '.java': 'text/x-java-source',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.jsx': 'application/javascript',
  '.key': 'application/vnd.apple.keynote',
  '.kt': 'text/x-kotlin',
  '.kts': 'text/x-kotlin',
  '.less': 'text/css',
  '.log': 'text/plain',
  '.lua': 'text/plain',
  '.m': 'text/x-c',
  '.m4a': 'audio/mp4',
  '.md': 'text/markdown',
  '.mdx': 'text/markdown',
  '.mjs': 'application/javascript',
  '.mkv': 'video/x-matroska',
  '.mm': 'text/x-c++',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.msgpack': 'application/vnd.msgpack',
  '.numbers': 'application/vnd.apple.numbers',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ogg': 'audio/ogg',
  '.pages': 'application/vnd.apple.pages',
  '.parquet': 'application/vnd.apache.parquet',
  '.patch': 'text/x-diff',
  '.pdf': 'application/pdf',
  '.php': 'text/x-php',
  '.pl': 'text/x-perl',
  '.png': 'image/png',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.prisma': 'text/plain',
  '.properties': 'text/plain',
  '.proto': 'text/plain',
  '.ps1': 'text/plain',
  '.py': 'text/x-python',
  '.r': 'text/plain',
  '.rar': 'application/vnd.rar',
  '.rb': 'text/x-ruby',
  '.rs': 'text/x-rust',
  '.rtf': 'application/rtf',
  '.scala': 'text/plain',
  '.scss': 'text/css',
  '.sh': 'application/x-sh',
  '.sql': 'application/sql',
  '.sqlite': 'application/vnd.sqlite3',
  '.sqlite3': 'application/vnd.sqlite3',
  '.svelte': 'text/html',
  '.svg': 'image/svg+xml',
  '.swift': 'text/x-swift',
  '.tar': 'application/x-tar',
  '.tf': 'text/plain',
  '.tgz': 'application/gzip',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.toml': 'application/toml',
  '.ts': 'application/typescript',
  '.tsv': 'text/tab-separated-values',
  '.tsx': 'application/typescript',
  '.txt': 'text/plain',
  '.vue': 'text/html',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xml': 'application/xml',
  '.xz': 'application/x-xz',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.zig': 'text/plain',
  '.zip': 'application/zip',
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

  // Archive / container magic bytes run AFTER extension matching so OOXML
  // (.docx/.xlsx/.pptx), OpenDocument (.odt/.ods/.odp), and .epub keep their
  // specific MIME instead of collapsing to generic application/zip.
  if (headerBytes && headerBytes.byteLength >= 4) {
    if (
      headerBytes[0] === 0x50 &&
      headerBytes[1] === 0x4b &&
      (headerBytes[2] === 0x03 || headerBytes[2] === 0x05 || headerBytes[2] === 0x07) &&
      (headerBytes[3] === 0x04 || headerBytes[3] === 0x06 || headerBytes[3] === 0x08)
    ) {
      return 'application/zip';
    }
    if (headerBytes[0] === 0x1f && headerBytes[1] === 0x8b) {
      return 'application/gzip';
    }
    if (
      headerBytes.byteLength >= 6 &&
      headerBytes[0] === 0x37 &&
      headerBytes[1] === 0x7a &&
      headerBytes[2] === 0xbc &&
      headerBytes[3] === 0xaf &&
      headerBytes[4] === 0x27 &&
      headerBytes[5] === 0x1c
    ) {
      return 'application/x-7z-compressed';
    }
    if (
      headerBytes.byteLength >= 7 &&
      headerBytes[0] === 0x52 &&
      headerBytes[1] === 0x61 &&
      headerBytes[2] === 0x72 &&
      headerBytes[3] === 0x21 &&
      headerBytes[4] === 0x1a &&
      headerBytes[5] === 0x07
    ) {
      return 'application/vnd.rar';
    }
    if (
      headerBytes.byteLength >= 16 &&
      String.fromCharCode(...headerBytes.subarray(0, 15)) === 'SQLite format 3' &&
      headerBytes[15] === 0x00
    ) {
      return 'application/vnd.sqlite3';
    }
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
