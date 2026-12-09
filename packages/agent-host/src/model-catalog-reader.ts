/**
 * In-memory reference catalog. Default is Pi builtins (offline bootstrap).
 * Host may replace it with a models.dev snapshot via installModelCatalogSnapshot.
 * Apps never import Pi packages; they query via IPC.
 */
import {
  getBuiltinImageModels,
  getBuiltinModels,
  getBuiltinProviders,
} from '@earendil-works/pi-ai/providers/all';
import type {
  ImageModelCatalogEntry,
  ImageModelCatalogSearchResult,
  ModelCatalogEntry,
  ModelCatalogSearchRequest,
  ModelCatalogSearchResult,
  ModelCatalogSource,
  ModelCatalogStatus,
  ModelInputModality,
} from '@piwin/contracts';
import agentHostPackage from '../package.json' with { type: 'json' };

// The Host bundle inlines this package metadata. Resolving pi-ai/package.json at
// runtime is unreliable because pi-ai is bundled and does not export package.json.
const configuredPiAiVersion = agentHostPackage.dependencies?.['@earendil-works/pi-ai'];
const PI_AI_CATALOG_VERSION =
  typeof configuredPiAiVersion === 'string' ? configuredPiAiVersion : 'unknown';

export type ModelCatalogSnapshot = {
  entries: readonly ModelCatalogEntry[];
  imageEntries: readonly ImageModelCatalogEntry[];
  catalogVersion: string;
  source: ModelCatalogSource;
  fetchedAt?: string;
};

function flattenCatalog(): ModelCatalogEntry[] {
  const entries: ModelCatalogEntry[] = [];
  for (const catalogProviderId of getBuiltinProviders()) {
    const models = getBuiltinModels(catalogProviderId);
    for (const model of models) {
      if (!model || typeof model.id !== 'string' || !model.id) {
        continue;
      }
      const rawInput = Array.isArray(model.input) ? model.input : ['text'];
      const input: ModelInputModality[] = rawInput.filter(
        (item): item is ModelInputModality => item === 'text' || item === 'image',
      );
      entries.push({
        catalogProviderId,
        modelId: model.id,
        name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : model.id,
        input: input.length > 0 ? input : ['text'],
        reasoning: model.reasoning === true,
        contextWindow: typeof model.contextWindow === 'number' ? model.contextWindow : 128_000,
        maxTokens: typeof model.maxTokens === 'number' ? model.maxTokens : 8_192,
        cost: {
          input: model.cost?.input ?? 0,
          output: model.cost?.output ?? 0,
          cacheRead: model.cost?.cacheRead ?? 0,
          cacheWrite: model.cost?.cacheWrite ?? 0,
        },
      });
    }
  }
  return entries;
}

function flattenImagesCatalog(): ImageModelCatalogEntry[] {
  const entries: ImageModelCatalogEntry[] = [];
  for (const providerId of getBuiltinProviders()) {
    const models = getBuiltinImageModels(providerId);
    for (const model of models) {
      const rawInput = Array.isArray(model.input) ? model.input : ['text'];
      const input: ModelInputModality[] = rawInput.filter(
        (item): item is ModelInputModality => item === 'text' || item === 'image',
      );
      const rawOutput = Array.isArray(model.output) ? model.output : ['image'];
      const output: ModelInputModality[] = rawOutput.filter(
        (item): item is ModelInputModality => item === 'text' || item === 'image',
      );
      entries.push({
        catalogProviderId: providerId,
        modelId: model.id,
        name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : model.id,
        input: input.length > 0 ? input : ['text'],
        output: output.length > 0 ? output : ['image'],
      });
    }
  }
  return entries;
}

let installedSnapshot: ModelCatalogSnapshot | null = null;
let cachedPiEntries: ModelCatalogEntry[] | null = null;
let cachedPiImageEntries: ImageModelCatalogEntry[] | null = null;

function getPiEntries(): ModelCatalogEntry[] {
  if (!cachedPiEntries) {
    cachedPiEntries = flattenCatalog();
  }
  return cachedPiEntries;
}

function getPiImageEntries(): ImageModelCatalogEntry[] {
  if (!cachedPiImageEntries) {
    cachedPiImageEntries = flattenImagesCatalog();
  }
  return cachedPiImageEntries;
}

function getAllEntries(): ModelCatalogEntry[] {
  return installedSnapshot ? [...installedSnapshot.entries] : getPiEntries();
}

function getAllImagesEntries(): ImageModelCatalogEntry[] {
  return installedSnapshot ? [...installedSnapshot.imageEntries] : getPiImageEntries();
}

function activeCatalogVersion(): string {
  return installedSnapshot?.catalogVersion ?? PI_AI_CATALOG_VERSION;
}

/**
 * Replace the in-memory reference catalog. Host calls this after loading or
 * syncing a models.dev snapshot. Does not persist.
 */
export function installModelCatalogSnapshot(snapshot: ModelCatalogSnapshot): void {
  installedSnapshot = {
    entries: [...snapshot.entries],
    imageEntries: [...snapshot.imageEntries],
    catalogVersion: snapshot.catalogVersion,
    source: snapshot.source,
    ...(snapshot.fetchedAt ? { fetchedAt: snapshot.fetchedAt } : {}),
  };
}

/** Drop an installed snapshot so lookups fall back to Pi builtins. */
export function resetModelCatalogSnapshot(): void {
  installedSnapshot = null;
}

export function getModelCatalogStatus(): ModelCatalogStatus {
  const snapshot = installedSnapshot;
  if (!snapshot) {
    return {
      source: 'pi-bootstrap',
      catalogVersion: PI_AI_CATALOG_VERSION,
      entryCount: getPiEntries().length,
      imageEntryCount: getPiImageEntries().length,
    };
  }
  return {
    source: snapshot.source,
    catalogVersion: snapshot.catalogVersion,
    ...(snapshot.fetchedAt ? { fetchedAt: snapshot.fetchedAt } : {}),
    entryCount: snapshot.entries.length,
    imageEntryCount: snapshot.imageEntries.length,
  };
}

/**
 * Strip common effort or variant suffixes like `-high`, `-low`, `-thinking`, `:thinking`, etc.
 */
export function stripModelEffortOrVariantSuffix(id: string): string {
  let current = id;
  const suffixPattern = /[-:_](high|low|medium|max|xhigh|minimal|thinking|nothinking|free)(?=[^a-z0-9]|$)/i;
  while (suffixPattern.test(current)) {
    const next = current.replace(suffixPattern, '');
    if (next === current || next.length === 0) break;
    current = next;
  }
  return current;
}

function scoreMatch(entry: ModelCatalogEntry, query: string): number {
  const q = query.toLowerCase();
  const id = entry.modelId.toLowerCase();
  const name = entry.name.toLowerCase();
  if (id.startsWith(q)) return 300;
  if (name.startsWith(q)) return 200;
  if (id.includes(q) || name.includes(q)) return 100;
  const strippedQ = stripModelEffortOrVariantSuffix(q);
  if (strippedQ !== q && strippedQ.length >= 2) {
    if (id.startsWith(strippedQ)) return 280;
    if (name.startsWith(strippedQ)) return 180;
    if (id.includes(strippedQ) || name.includes(strippedQ)) return 90;
  }
  return 0;
}

export function searchPiCatalog(request: ModelCatalogSearchRequest = {}): ModelCatalogSearchResult {
  const limitRaw = request.limit ?? 50;
  const limit = Math.min(200, Math.max(1, Math.floor(limitRaw)));
  const query = request.query?.trim() ?? '';
  const catalogProviderId = request.catalogProviderId?.trim();
  const inputIncludes = request.inputIncludes;

  let entries = getAllEntries();
  if (catalogProviderId) {
    entries = entries.filter((entry) => entry.catalogProviderId === catalogProviderId);
  }
  if (inputIncludes) {
    entries = entries.filter((entry) => entry.input.includes(inputIncludes));
  }
  if (query) {
    entries = entries
      .map((entry) => ({ entry, score: scoreMatch(entry, query) }))
      .filter((item) => item.score > 0)
      .sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score;
        const providerCmp = left.entry.catalogProviderId.localeCompare(
          right.entry.catalogProviderId,
        );
        if (providerCmp !== 0) return providerCmp;
        return left.entry.modelId.localeCompare(right.entry.modelId);
      })
      .map((item) => item.entry);
  } else {
    entries = [...entries].sort((left, right) => {
      const providerCmp = left.catalogProviderId.localeCompare(right.catalogProviderId);
      if (providerCmp !== 0) return providerCmp;
      return left.modelId.localeCompare(right.modelId);
    });
  }

  return {
    entries: entries.slice(0, limit),
    catalogVersion: activeCatalogVersion(),
  };
}

/** First catalog hit for modelId (any provider). Prefer exact id match. */
export function lookupCatalogByModelId(modelId: string): ModelCatalogEntry | undefined {
  const id = modelId.trim();
  if (!id) return undefined;
  const entries = getAllEntries();
  const exact = entries.find((entry) => entry.modelId === id);
  if (exact) return exact;
  const lower = id.toLowerCase();
  const caseInsensitive = entries.find((entry) => entry.modelId.toLowerCase() === lower);
  if (caseInsensitive) return caseInsensitive;
  // Match catalog entries where the bare name (after last slash) matches this id
  const slashMatch = entries.find((entry) => splitModelName(entry.modelId).toLowerCase() === lower);
  if (slashMatch) return slashMatch;
  const name = splitModelName(id);
  if (name !== id) {
    const fromName = lookupCatalogByModelId(name);
    if (fromName) return fromName;
  }
  const stripped = stripModelEffortOrVariantSuffix(id);
  if (stripped !== id) {
    const fromStripped = lookupCatalogByModelId(stripped);
    if (fromStripped) return fromStripped;
  }
  return undefined;
}

/**
 * Fill missing capability/limit fields from catalog. Never overwrites user-set values.
 */
export function enrichFromCatalog<T extends { id: string }>(
  entry: T,
  catalog: ModelCatalogEntry | undefined,
): T & {
  input?: readonly ModelInputModality[];
  reasoning?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  label?: string;
} {
  if (!catalog) {
    return entry;
  }
  const result = { ...entry } as T & {
    input?: readonly ModelInputModality[];
    reasoning?: boolean;
    contextWindow?: number;
    maxOutputTokens?: number;
    label?: string;
  };
  if (result.input === undefined) {
    result.input = catalog.input;
  }
  if (result.reasoning === undefined) {
    result.reasoning = catalog.reasoning;
  }
  if (result.contextWindow === undefined) {
    result.contextWindow = catalog.contextWindow;
  }
  if (result.maxOutputTokens === undefined) {
    result.maxOutputTokens = catalog.maxTokens;
  }
  if (
    (result as { label?: string }).label === undefined &&
    catalog.name &&
    (catalog.name !== catalog.modelId || catalog.name !== (result as { id?: string }).id)
  ) {
    (result as { label?: string }).label = catalog.name;
  }
  return result;
}

/**
 * Extract the model name segment after the last `/`.
 * e.g. `openai/gpt-image-1` → `gpt-image-1`.
 */
export function splitModelName(modelId: string): string {
  const idx = modelId.lastIndexOf('/');
  return idx >= 0 ? modelId.slice(idx + 1) : modelId;
}

/**
 * Return image-generation models from the active snapshot (Pi bootstrap if none).
 */
export function searchPiImagesCatalog(): ImageModelCatalogSearchResult {
  return {
    entries: getAllImagesEntries(),
    catalogVersion: activeCatalogVersion(),
  };
}
