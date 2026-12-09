export class ImageGenConfigError extends Error {
  readonly name = 'ImageGenConfigError';
}

export type GeneratedImage = {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  revisedPrompt?: string;
};

const BASE64_BODY_SRC = '[A-Za-z0-9+/=]+(?:[\\r\\n]+[A-Za-z0-9+/=]+)*';
const DATA_IMAGE_URL_SRC = `data:image\\/[a-z0-9.+-]+;base64,${BASE64_BODY_SRC}`;
const MARKDOWN_IMAGE_RE = new RegExp(
  `!\\[[^\\]\\r\\n]*\\]\\(\\s*<?(${DATA_IMAGE_URL_SRC}|https?:\\/\\/[^)\\s>]+)>?(?:\\s+(?:"[^"]*"|'[^']*'))?\\s*\\)`,
  'gi',
);
const INLINE_DATA_IMAGE_URL_RE = new RegExp(DATA_IMAGE_URL_SRC, 'gi');

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function base64ToBytes(base64Data: string): Uint8Array {
  const normalized = base64Data.replace(/\s/g, '');
  if (
    normalized.length === 0 ||
    normalized.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)
  ) {
    throw new ImageGenConfigError('image_gen: provider returned invalid base64');
  }
  return new Uint8Array(Buffer.from(normalized, 'base64'));
}

function sniffGeneratedImageMimeType(bytes: Uint8Array): GeneratedImage['mimeType'] {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  throw new ImageGenConfigError(
    'image_gen: provider returned unsupported or invalid image bytes (expected PNG, JPEG, WebP, or GIF)',
  );
}

function generatedImage(bytes: Uint8Array, revisedPrompt?: string): GeneratedImage {
  const result: GeneratedImage = { bytes, mimeType: sniffGeneratedImageMimeType(bytes) };
  if (revisedPrompt) result.revisedPrompt = revisedPrompt;
  return result;
}

function decodeDataUrl(value: string): Uint8Array | null {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([\s\S]+)$/i.exec(value.trim());
  return match?.[1] ? base64ToBytes(match[1]) : null;
}

export async function readProviderJson(response: Response, modelId: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new ImageGenConfigError(`image_gen: provider returned invalid JSON (${modelId})`);
  }
}

function sanitizeProviderMessage(value: string): string {
  return value
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|api)-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export async function providerHttpError(
  response: Response,
  modelId: string,
): Promise<ImageGenConfigError> {
  let detail = '';
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed = asRecord(JSON.parse(text));
        const nestedError = asRecord(parsed?.error);
        detail = optionalString(nestedError?.message) ?? optionalString(parsed?.message) ?? text;
      } catch {
        detail = text;
      }
    }
  } catch {
    // The status and model still provide a stable boundary error.
  }
  const safeDetail = sanitizeProviderMessage(detail);
  return new ImageGenConfigError(
    `image_gen: provider returned HTTP ${response.status} (${modelId})${safeDetail ? `: ${safeDetail}` : ''}`,
  );
}

async function downloadGeneratedImage(
  urlValue: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  revisedPrompt?: string,
): Promise<GeneratedImage> {
  const inline = decodeDataUrl(urlValue);
  if (inline) return generatedImage(inline, revisedPrompt);

  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new ImageGenConfigError('image_gen: provider returned an invalid image URL');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) {
    throw new ImageGenConfigError('image_gen: provider returned an unsafe image URL');
  }
  const response = await fetchImpl(url, { signal });
  if (!response.ok) {
    throw new ImageGenConfigError(
      `image_gen: failed to download generated image (HTTP ${response.status})`,
    );
  }
  return generatedImage(new Uint8Array(await response.arrayBuffer()), revisedPrompt);
}

export async function parseOpenAiImages(
  payload: unknown,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<GeneratedImage[]> {
  const data = asRecord(payload)?.data;
  if (!Array.isArray(data)) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  const images: GeneratedImage[] = [];
  for (const rawItem of data) {
    const item = asRecord(rawItem);
    if (!item) continue;
    const revisedPrompt = optionalString(item.revised_prompt);
    const base64 = optionalString(item.b64_json);
    if (base64) {
      const inline = decodeDataUrl(base64);
      images.push(generatedImage(inline ?? base64ToBytes(base64), revisedPrompt));
      continue;
    }
    const url = optionalString(item.url);
    if (url) {
      images.push(await downloadGeneratedImage(url, signal, fetchImpl, revisedPrompt));
    }
  }
  if (images.length === 0) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  return images;
}

export function parseGoogleImages(payload: unknown): GeneratedImage[] {
  const predictions = asRecord(payload)?.predictions;
  if (!Array.isArray(predictions)) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  const images: GeneratedImage[] = [];
  for (const rawItem of predictions) {
    const item = asRecord(rawItem);
    const base64 = optionalString(item?.bytesBase64Encoded);
    if (base64) images.push(generatedImage(base64ToBytes(base64)));
  }
  if (images.length === 0) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  return images;
}

/**
 * Fallback extractor for Gemini-compatible proxies that serialize generated
 * images inside `part.text` as Markdown (`![media](data:image/...;base64,...)`
 * or `![media](https://...)`) or bare `data:image/...;base64,...` strings.
 */
async function extractImagesFromText(
  text: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<GeneratedImage[]> {
  const images: GeneratedImage[] = [];
  for (const match of text.matchAll(MARKDOWN_IMAGE_RE)) {
    const target = match[1]?.trim();
    if (!target) continue;
    const inline = decodeDataUrl(target);
    if (inline) {
      images.push(generatedImage(inline));
      continue;
    }
    images.push(await downloadGeneratedImage(target, signal, fetchImpl));
  }
  if (images.length > 0) return images;

  for (const match of text.matchAll(INLINE_DATA_IMAGE_URL_RE)) {
    const inline = decodeDataUrl(match[0]);
    if (inline) images.push(generatedImage(inline));
  }
  return images;
}

/**
 * Parse a Gemini-native `:generateContent` response: images arrive as
 * `candidates[].content.parts[].inlineData.data` (or snake_case `inline_data.data`),
 * `fileData.fileUri` (or `file_data.file_uri`), or — on gateways translating
 * chat-style image outputs — embedded in `part.text` as Markdown/data URLs.
 */
export async function parseGeminiImages(
  payload: unknown,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<GeneratedImage[]> {
  const candidates = asRecord(payload)?.candidates;
  if (!Array.isArray(candidates)) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  const images: GeneratedImage[] = [];
  const textParts: string[] = [];
  for (const rawCandidate of candidates) {
    const candidate = asRecord(rawCandidate);
    const content = asRecord(candidate?.content);
    const parts = content?.parts;
    if (!Array.isArray(parts)) continue;
    for (const rawPart of parts) {
      const part = asRecord(rawPart);
      if (!part || part.thought === true) continue;
      const inlineData = asRecord(part.inlineData) ?? asRecord(part.inline_data);
      const base64 = optionalString(inlineData?.data);
      if (base64) {
        const inline = decodeDataUrl(base64);
        images.push(generatedImage(inline ?? base64ToBytes(base64)));
        continue;
      }
      const fileData = asRecord(part.fileData) ?? asRecord(part.file_data);
      const fileUri = optionalString(fileData?.fileUri) ?? optionalString(fileData?.file_uri);
      if (fileUri) {
        images.push(await downloadGeneratedImage(fileUri, signal, fetchImpl));
        continue;
      }
      const text = optionalString(part.text);
      if (text) textParts.push(text);
    }
  }
  if (images.length === 0) {
    for (const text of textParts) {
      images.push(...(await extractImagesFromText(text, signal, fetchImpl)));
    }
  }
  if (images.length === 0) {
    throw new ImageGenConfigError('image_gen: provider returned no image data');
  }
  return images;
}
