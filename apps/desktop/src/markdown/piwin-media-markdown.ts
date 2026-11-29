export const PIWIN_MEDIA_PROTOCOL = 'piwin-media://';

const PIWIN_MEDIA_SRC_PATTERN = /^piwin-media:\/\/([a-zA-Z0-9._-]+)$/;
const INLINE_PIWIN_MEDIA_PATTERN =
  /!\[[^\]]*\]\(\s*piwin-media:\/\/([a-zA-Z0-9._-]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/**
 * Parse a `piwin-media://<mediaId>` image source strictly. Rejects traversal (`..`),
 * slashes, queries, fragments, and non-matching schemes.
 */
export function parsePiwinMediaId(src: string | undefined): string | undefined {
  if (!src) {
    return undefined;
  }
  const match = src.trim().match(PIWIN_MEDIA_SRC_PATTERN);
  const mediaId = match?.[1];
  if (!mediaId || mediaId.includes('..')) {
    return undefined;
  }
  return mediaId;
}

/**
 * Extract all `mediaId`s referenced inline via `![...](piwin-media://<id>)`,
 * ignoring fenced code blocks and inline code spans.
 */
export function extractInlinePiwinMediaIds(markdown: string): ReadonlySet<string> {
  if (!markdown || !markdown.includes(PIWIN_MEDIA_PROTOCOL)) {
    return new Set();
  }
  const stripped = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    .replace(/`[^`\n]+`/g, '');

  const ids = new Set<string>();
  INLINE_PIWIN_MEDIA_PATTERN.lastIndex = 0;
  let match = INLINE_PIWIN_MEDIA_PATTERN.exec(stripped);
  while (match) {
    const id = match[1];
    if (id && !id.includes('..')) {
      ids.add(id);
    }
    match = INLINE_PIWIN_MEDIA_PATTERN.exec(stripped);
  }
  return ids;
}
