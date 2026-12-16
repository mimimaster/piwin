/**
 * Runtime entry for the `knowledge` official feature module (ADR 0106).
 */
import { mkdir } from 'node:fs/promises';
import { formatError } from '@piwin/contracts';
import { createFolderRag, createHttpReranker, createParserRegistry } from '@piwin/doc-rag';
import { createEmbeddingProvider, createNoteStore, getNotesRoot } from '@piwin/notes';
import { createDoccardsGenerationRegistry } from '../../commands/doccards-generation-jobs.js';
import { createDoccardsIngestionRegistry } from '../../commands/doccards-job-commands.js';
import { publishKnowledgeBasesChanged } from '../../commands/knowledge-base-commands.js';
import { handleKnowledgeCommand } from '../../commands/knowledge-commands.js';
import { createDefaultPiwinConfig, loadPiwinConfig } from '../../config-store.js';
import { createTwoStageCompleteJson } from '../../doccards-draft-cards.js';
import { openDoccardReviewSession } from '../../doccards-review-session.js';
import { recoverKnowledgeBaseRegistry } from '../../knowledge-base-registry.js';
import {
  assertKnownKnowledgeBaseIds,
  listKnowledgeBaseSummaries,
} from '../../knowledge-base-service.js';
import { loadMountedKnowledgeBaseNamesForSession } from '../../knowledge-system-prompt.js';
import { buildKnowledgeTools } from '../../knowledge-tools.js';
import { resolveKnowledgeHttpApiKey, resolveNotesEmbeddingApiKey } from '../../notes-embedding-secret.js';
import { buildNotesTools } from '../../notes-tools.js';
import { getPiwinRoot } from '../../paths.js';
import type { OfficialHostModuleEntry } from '../module-entry-types.js';

export const knowledgeModuleEntry: OfficialHostModuleEntry = {
  id: 'knowledge',

  initSync(deps, options) {
    deps.doccardsGeneration ??= createDoccardsGenerationRegistry();
    deps.doccardsIngestion = createDoccardsIngestionRegistry({
      onTerminal: () => {
        void publishKnowledgeBasesChanged({
          getNotesServices: () => deps.getNotesServices(),
          getCardStore: () => deps.getCardStore(),
          getFolderRag: () => deps.getFolderRag(),
          loadConfig: () => loadPiwinConfig(deps.options?.piwinRoot ?? options.piwinRoot),
          push: (message) => deps.push(message),
          ...(deps.doccardsIngestion ? { ingestionJobs: deps.doccardsIngestion } : {}),
          ...((deps.options?.piwinRoot ?? options.piwinRoot) !== undefined
            ? { piwinRoot: deps.options?.piwinRoot ?? options.piwinRoot }
            : {}),
        });
      },
    });
    void recoverKnowledgeBaseRegistry(options.piwinRoot).catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `knowledge base recovery failed: ${formatError(error)}`,
      });
    });
    void (async () => {
      const notesRoot = getNotesRoot(getPiwinRoot(options.piwinRoot));
      await mkdir(notesRoot, { recursive: true });
      const rag = await deps.getFolderRag();
      if (!(await rag.isIndexed(notesRoot))) {
        await rag.indexFolder(notesRoot);
      }
    })().catch((error: unknown) => {
      deps.push({
        type: 'host/log',
        level: 'warn',
        message: `notes knowledge backfill failed: ${formatError(error)}`,
      });
    });
  },

  async dispose(deps) {
    deps.notesServices = null;
    if (deps.folderRag) {
      try {
        deps.folderRag.close();
      } catch {
        // best-effort shutdown
      }
      deps.folderRag = null;
      deps.folderRagKey = null;
    }
  },

  async getNotesServices(deps) {
    if (!deps.notesServices) {
      const rootDir = getPiwinRoot(deps.options.piwinRoot);
      const config = await loadPiwinConfig(rootDir);
      if (config.notes?.enabled === false) {
        throw new Error('Notes are disabled (config.notes.enabled=false).');
      }
      const store = createNoteStore({ piwinRoot: rootDir });
      deps.notesServices = { store };
    }
    return deps.notesServices;
  },

  async getFolderRag(deps) {
    const rootDir = getPiwinRoot(deps.options.piwinRoot);
    const config = await loadPiwinConfig(rootDir);
    const mineruConfig = config.knowledge?.parser?.mineru;
    const unstructuredConfig = config.knowledge?.parser?.unstructured;
    const mineruEnabled = mineruConfig?.enabled === true && Boolean(mineruConfig.baseUrl?.trim());
    const unstructuredEnabled =
      unstructuredConfig?.enabled === true && Boolean(unstructuredConfig.baseUrl?.trim());
    const ragKey = JSON.stringify({
      mineruEnabled,
      mineruUrl: mineruConfig?.baseUrl ?? '',
      mineruRef: mineruConfig?.apiKeyRef ?? '',
      unstructuredEnabled,
      unstructuredUrl: unstructuredConfig?.baseUrl ?? '',
      unstructuredRef: unstructuredConfig?.apiKeyRef ?? '',
      embed: config.notes?.embedding?.model ?? '',
      rerank: config.knowledge?.reranker?.enabled === true,
      rerankUrl: config.knowledge?.reranker?.baseUrl ?? '',
    });
    if (deps.folderRag && deps.folderRagKey === ragKey) {
      return deps.folderRag;
    }
    if (deps.folderRag) {
      try {
        deps.folderRag.close();
      } catch {
        // recreate below
      }
      deps.folderRag = null;
    }
    let embeddingProvider: import('@piwin/contracts').EmbeddingProvider | undefined;
    if (config.notes?.embedding) {
      const apiKey = await resolveNotesEmbeddingApiKey(config.notes.embedding);
      const provider = createEmbeddingProvider({
        config: config.notes.embedding,
        ...(apiKey ? { apiKey } : {}),
      });
      if (provider) embeddingProvider = provider;
    }
    let reranker: import('@piwin/contracts').SharedReranker | undefined;
    const rerankConfig = config.knowledge?.reranker;
    if (rerankConfig?.enabled === true && rerankConfig.baseUrl && rerankConfig.model) {
      const apiKey = await resolveKnowledgeHttpApiKey(rerankConfig);
      reranker = createHttpReranker({
        providerId: rerankConfig.provider ?? 'openai-compatible',
        modelId: rerankConfig.model,
        baseUrl: rerankConfig.baseUrl,
        ...(apiKey ? { apiKey } : {}),
        ...(typeof rerankConfig.topK === 'number' ? { topK: rerankConfig.topK } : {}),
        ...(typeof rerankConfig.timeoutMs === 'number' ? { timeoutMs: rerankConfig.timeoutMs } : {}),
      });
    }
    const mineruKey = mineruEnabled ? await resolveKnowledgeHttpApiKey(mineruConfig) : undefined;
    const unstructuredKey = unstructuredEnabled
      ? await resolveKnowledgeHttpApiKey(unstructuredConfig)
      : undefined;
    deps.folderRag = createFolderRag({
      piwinRoot: rootDir,
      ...(embeddingProvider ? { embeddingProvider } : {}),
      ...(reranker ? { reranker } : {}),
      parserRegistry: createParserRegistry({
        mineruEnabled,
        unstructuredEnabled,
        ...(mineruEnabled && mineruConfig?.baseUrl
          ? {
              mineru: {
                baseUrl: mineruConfig.baseUrl,
                ...(mineruKey ? { apiKey: mineruKey } : {}),
                ...(typeof mineruConfig.timeoutMs === 'number'
                  ? { timeoutMs: mineruConfig.timeoutMs }
                  : {}),
              },
            }
          : {}),
        ...(unstructuredEnabled && unstructuredConfig?.baseUrl
          ? {
              unstructured: {
                baseUrl: unstructuredConfig.baseUrl,
                ...(unstructuredKey ? { apiKey: unstructuredKey } : {}),
                ...(typeof unstructuredConfig.timeoutMs === 'number'
                  ? { timeoutMs: unstructuredConfig.timeoutMs }
                  : {}),
              },
            }
          : {}),
      }),
    });
    deps.folderRagKey = ragKey;
    return deps.folderRag;
  },

  buildKnowledgeContext(deps) {
    return {
      getNotesServices: () => deps.getNotesServices(),
      getCardStore: () => deps.getCardStore(),
      getFolderRag: () => deps.getFolderRag(),
      loadConfig: () => loadPiwinConfig(deps.options.piwinRoot),
      push: (message) => deps.push(message),
      ...(deps.doccardsIngestion ? { ingestionJobs: deps.doccardsIngestion } : {}),
      ...(deps.doccardsGeneration ? { generationJobs: deps.doccardsGeneration } : {}),
      completeJson: createTwoStageCompleteJson(() => loadPiwinConfig(deps.options.piwinRoot)),
      openReviewSession: (input) =>
        openDoccardReviewSession({
          ...input,
          createSession: (createInput) => deps.createSession(createInput),
          bindSession: (session, projectPath, sessionName, lineage) =>
            deps.bindSession(session, projectPath, sessionName, lineage),
          getTranscriptStore: (sessionId, projectPath) =>
            deps.transcriptStores.get(sessionId, projectPath),
        }),
      ...(deps.options.piwinRoot ? { piwinRoot: deps.options.piwinRoot } : {}),
    };
  },

  handleDomainCommand(command, requestId, context) {
    return handleKnowledgeCommand(command, requestId, context.knowledge);
  },

  async buildSessionTools(ctx) {
    const tools = [];
    const registerKnowledgeTools = Boolean(ctx.getFolderRag);
    const studyActive =
      ctx.effectiveModules === undefined || ctx.effectiveModules.has('study');
    if (registerKnowledgeTools && ctx.getFolderRag) {
      tools.push(
        ...buildKnowledgeTools({
          sessionId: ctx.sessionId,
          piwinRoot: ctx.piwinRoot ?? ctx.rootDir,
          getFolderRag: ctx.getFolderRag,
          ...(ctx.getNotesServices ? { getNotesServices: ctx.getNotesServices } : {}),
          loadConfig: async () => ctx.config ?? createDefaultPiwinConfig(),
          ...(ctx.isIndexing ? { isIndexing: ctx.isIndexing } : {}),
          ...(studyActive && ctx.getCardStore ? { getCardStore: ctx.getCardStore } : {}),
        }),
      );
    }
    if (ctx.getNotesServices && ctx.config?.notes?.enabled !== false) {
      try {
        const notesServices = await ctx.getNotesServices();
        if (ctx.getFolderRag) {
          const rag = await ctx.getFolderRag();
          tools.push(
            ...buildNotesTools({
              store: notesServices.store,
              rag,
              enabled: true,
              piwinRoot: ctx.piwinRoot ?? ctx.rootDir,
              ...(registerKnowledgeTools ? { includeReadTools: false } : {}),
            }),
          );
        }
      } catch (error) {
        const message = formatError(error);
        ctx.onDiagnostic?.({
          capability: 'notes',
          message: `notes composition failed; capability omitted or degraded: ${message}`,
        });
      }
    }
    return tools;
  },

  async assertKnownKnowledgeBaseIds(deps, baseIds) {
    await assertKnownKnowledgeBaseIds(
      {
        ...(deps.options.piwinRoot !== undefined ? { piwinRoot: deps.options.piwinRoot } : {}),
        getFolderRag: () => deps.getFolderRag(),
        getNotesServices: () => deps.getNotesServices(),
        loadConfig: () => loadPiwinConfig(deps.options.piwinRoot),
      },
      baseIds,
    );
  },

  loadMountedKnowledgeBaseNames(piwinRoot, sessionId) {
    return loadMountedKnowledgeBaseNamesForSession(piwinRoot, sessionId);
  },

  isKnowledgeFolderIndexing(deps, folderKey) {
    return deps.doccardsIngestion?.isRunning(folderKey) ?? false;
  },
};

export default knowledgeModuleEntry;
