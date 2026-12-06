import { describe, expect, it } from 'vitest';
import {
  createRemoteCapabilities,
  projectRemotePush,
  projectRemoteResponse,
  projectRemoteSettingsData,
} from './remote-projection.js';

describe('remote settings projection', () => {
  it('keeps renderable settings while removing secrets and pairing credentials', () => {
    const projected = projectRemoteSettingsData({
      root: '/Users/private/.piwin',
      snapshot: {
        schemaVersion: 2,
        revision: 'settings-revision',
        runtimeRevision: 'runtime-revision',
        domainRevisions: { thinking: 'abc' },
        config: {
          hostMode: 'sdk',
          providers: [
            {
              id: 'provider-1',
              protocol: 'openai-compatible',
              name: 'Private provider',
              baseUrl: 'https://models.example.test/v1',
              apiKeyEnv: 'PRIVATE_API_KEY',
              apiKeyRef: 'keychain:provider-1',
              headers: { Authorization: 'Bearer secret' },
              models: [{ id: 'model-1', label: 'Model One' }],
            },
          ],
          desktop: {
            lastSession: {
              sessionId: 'session-1',
              scope: { kind: 'project', projectPath: '/Users/private/Projects/piwin' },
            },
          },
          skills: {
            extraPaths: ['/Users/private/.cursor/skills'],
            disabledIds: ['disabled-skill'],
            excludedIds: ['aws-cdk'],
          },
          subagents: {
            profiles: [],
            schemes: [{ id: 'scheme-1', name: 'Visual review' }],
            maxConcurrency: 4,
            maxTasksPerRun: 8,
            processIsolation: 'required',
            parallelWritePolicy: 'worktree-only',
            dirtyBasePolicy: 'ask',
          },
          remote: {
            enabled: true,
            gatewayUrl: 'wss://gateway.example.test',
            tokenRef: 'keychain:remote',
          },
        },
      },
    });

    expect(projected).toMatchObject({
      snapshot: {
        schemaVersion: 2,
        revision: 'settings-revision',
        runtimeRevision: 'runtime-revision',
        domainRevisions: { thinking: 'abc' },
        config: {
          hostMode: 'sdk',
          providers: [
            {
              id: 'provider-1',
              name: 'Private provider',
              baseUrl: 'https://models.example.test/v1',
              apiKeyEnv: '[stored-secret]',
              apiKeyRef: '[stored-secret]',
              models: [{ id: 'model-1', label: 'Model One' }],
            },
          ],
          desktop: {
            lastSession: {
              sessionId: 'session-1',
            },
          },
          skills: {
            extraPaths: ['/Users/private/.cursor/skills'],
            disabledIds: ['disabled-skill'],
            excludedIds: ['aws-cdk'],
          },
          subagents: {
            schemes: [{ id: 'scheme-1', name: 'Visual review' }],
          },
        },
      },
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain('/Users/private/.cursor/skills');
    expect(serialized).not.toContain('/Users/private/.piwin');
    expect(serialized).not.toContain('/Users/private/Projects/piwin');
    expect(serialized).not.toContain('PRIVATE_API_KEY');
    expect(serialized).not.toContain('Bearer secret');
    expect(serialized).not.toContain('keychain:');
    expect(serialized).toContain('[stored-secret]');
    expect(serialized).toContain('"desktop"');
    expect(serialized).not.toContain('"remote"');
  });

  it('keeps oauth:devin refs so Settings can tell a Devin account from a pasted token', () => {
    const projected = projectRemoteSettingsData({
      snapshot: {
        schemaVersion: 2,
        revision: 'rev-devin',
        runtimeRevision: 'rev-devin',
        domainRevisions: { web: 'w', codeSearch: 'c' },
        config: {
          web: {
            searchSources: [
              { id: 'devin', kind: 'devin', enabled: true, apiKeyRef: 'oauth:devin' },
              { id: 'brave', kind: 'brave', enabled: false, apiKeyRef: 'keychain:piwin-web-brave' },
            ],
          },
          codeSearch: {
            enabled: true,
            backend: 'windsurf',
            apiKeyRef: 'oauth:devin',
            apiKeyEnv: 'WINDSURF_API_KEY',
          },
        },
      },
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain('"apiKeyRef":"oauth:devin"');
    expect(serialized).not.toContain('keychain:piwin-web-brave');
    expect(serialized).toContain('[stored-secret]');
    expect(serialized).not.toContain('WINDSURF_API_KEY');
  });

  it('keeps knowledge reranker and notes extras in the settings projection', () => {
    const projected = projectRemoteSettingsData({
      snapshot: {
        schemaVersion: 2,
        revision: 'rev-1',
        runtimeRevision: 'rev-1',
        domainRevisions: { knowledge: 'hash-k', notes: 'hash-n' },
        config: {
          knowledge: {
            reranker: {
              enabled: true,
              provider: 'openai-compatible',
              baseUrl: 'https://api.example.com/v1',
              model: 'Qwen/Qwen3-Reranker-8B',
              apiKeyRef: 'keychain:knowledge-reranker',
            },
          },
          notes: {
            knowledgeExtras: {
              reranker: {
                enabled: true,
                model: 'Qwen/Qwen3-Reranker-8B',
                apiKeyRef: 'keychain:knowledge-reranker',
              },
            },
          },
        },
      },
    });
    expect(JSON.stringify(projected)).toContain('Qwen/Qwen3-Reranker-8B');
    expect(JSON.stringify(projected)).toContain('[stored-secret]');
    expect(JSON.stringify(projected)).not.toContain('keychain:knowledge-reranker');
  });

  it('keeps Host folder-picker paths so the shell can open a workspace', () => {
    const projected = projectRemoteResponse(
      { type: 'host/list-dir', path: '/Users/host' },
      {
        type: 'response',
        command: 'host/list-dir',
        success: true,
        data: {
          path: '/Users/host',
          parentPath: '/Users',
          homePath: '/Users/host',
          entries: [
            { name: 'Projects', kind: 'directory', path: '/Users/host/Projects' },
          ],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain('/Users/host/Projects');
    expect(serialized).not.toContain('[host-path]');
  });

  it('projects CLI launcher fields so the shell can edit and save them', () => {
    const command =
      '/Users/private/.local/share/fnm/node-versions/v24.11.1/installation/bin/node';
    const args = ['/Users/private/.piwin/bin/windsurf-search.mjs', '{{query}}'];
    const projected = projectRemoteSettingsData({
      snapshot: {
        schemaVersion: 2,
        revision: 'settings-revision',
        config: {
          web: {
            searchProvider: 'cli',
            searchSources: [
              {
                id: 'cli',
                kind: 'cli',
                enabled: true,
                command,
                args,
              },
            ],
          },
        },
      },
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain('"id":"cli"');
    expect(serialized).toContain('"kind":"cli"');
    expect(serialized).toContain('"enabled":true');
    expect(serialized).toContain('"command"');
    expect(serialized).toContain(command);
    expect(serialized).toContain('windsurf-search.mjs');
  });

  it('preserves providers with more than 128 models and removedModelIds in settings projection', () => {
    const models = Array.from({ length: 300 }, (_, index) => ({
      id: `model-${index}`,
      label: `Model ${index}`,
      enabled: false,
    }));
    const removedModelIds = Array.from({ length: 150 }, (_, index) => `removed-${index}`);
    const projected = projectRemoteSettingsData({
      snapshot: {
        schemaVersion: 2,
        revision: 'settings-revision',
        config: {
          providers: [
            {
              id: 'devin',
              protocol: 'openai-compatible',
              name: 'Devin',
              baseUrl: 'oauth://devin',
              source: 'subscription',
              models,
              removedModelIds,
            },
          ],
        },
      },
    }) as {
      snapshot: {
        config: {
          providers: Array<{ models: Array<{ id: string; enabled?: boolean }>; removedModelIds: string[] }>;
        };
      };
    };
    const provider = projected.snapshot.config.providers[0];
    expect(provider?.models).toHaveLength(300);
    expect(provider?.models[299]).toMatchObject({ id: 'model-299', enabled: false });
    expect(provider?.removedModelIds).toHaveLength(150);
    expect(provider?.removedModelIds[149]).toBe('removed-149');
  });
});

describe('remote session list storage projection', () => {
  it('projects offloaded residency without Host pack paths', () => {
    const projected = projectRemoteResponse(
      { type: 'session/list', scope: { kind: 'general' } },
      {
        type: 'response',
        command: 'session/list',
        success: true,
        data: {
          sessions: [
            {
              id: 'ses_off',
              scope: { kind: 'general' },
              workingDirectory: '',
              projectPath: '',
              updatedAt: '2026-08-12T00:00:00.000Z',
              messageCount: 2,
              isArchived: true,
              storage: {
                state: 'offloaded',
                packId: 'pack-1',
                packPath: '/Users/me/Drive/session.piwin-pack',
                packArchiveSha256: 'abc',
                coldPreview: 'preview',
                offloadedBytes: 99,
              },
            },
          ],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );
    expect(projected.success).toBe(true);
    if (!projected.success) throw new Error(projected.error);
    const sessions = (projected.data as { sessions: Array<Record<string, unknown>> }).sessions;
    expect(sessions[0]?.storage).toEqual({
      state: 'offloaded',
      packId: 'pack-1',
      coldPreview: 'preview',
      offloadedBytes: 99,
    });
    expect(JSON.stringify(projected.data)).not.toContain('/Users/me/Drive');
  });
});

describe('remote session resume projection', () => {
  it('preserves sanitized restored context usage', () => {
    const projected = projectRemoteResponse(
      { type: 'session/resume', sessionId: 'session-long' },
      {
        type: 'response',
        command: 'session/resume',
        success: true,
        data: {
          sessionId: 'session-long',
          live: true,
          messages: [],
          scope: { kind: 'general' },
          contextUsage: {
            sessionId: 'session-long',
            totalTokens: 505_510,
            cacheReadTokens: 503_680,
            updatedAt: '2026-08-09T11:24:22.004Z',
            source: 'assistant-usage',
          },
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      contextUsage: {
        sessionId: 'session-long',
        totalTokens: 505_510,
        cacheReadTokens: 503_680,
        source: 'assistant-usage',
      },
    });
  });
});

describe('remote session/list projection', () => {
  const context = {
    hostInstanceId: 'host-1',
    mode: 'sdk' as const,
    capabilities: createRemoteCapabilities(),
  };

  it('projects summaries plus count metadata and redacts Host paths', () => {
    const projected = projectRemoteResponse(
      {
        type: 'session/list',
        scope: { kind: 'general' },
        order: 'alphabetical',
        maxItems: 2000,
      },
      {
        type: 'response',
        command: 'session/list',
        success: true,
        data: {
          sessions: [
            {
              id: 'session-1',
              name: 'Remote chat',
              scope: { kind: 'general' },
              workingDirectory: '/Users/private/General',
              projectPath: '/Users/private/Projects/example',
              updatedAt: '2026-08-09T00:00:00.000Z',
              messageCount: 2,
            },
          ],
          totalCount: 7,
          truncated: true,
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    const serialized = JSON.stringify(projected.data);
    expect(serialized).not.toMatch(/\/Users\//);
    expect(serialized).not.toContain('projectPath');
    expect(serialized).not.toContain('workingDirectory');
    expect(projected.data).toEqual({
      sessions: [
        {
          sessionId: 'session-1',
          name: 'Remote chat',
          scope: 'general',
          updatedAt: '2026-08-09T00:00:00.000Z',
          messageCount: 2,
        },
      ],
      totalCount: 7,
      truncated: true,
    });
  });

  it('defaults omitted metadata without exposing Host paths', () => {
    const projected = projectRemoteResponse(
      { type: 'session/list' },
      {
        type: 'response',
        command: 'session/list',
        success: true,
        data: {
          sessions: [
            {
              id: 'session-legacy',
              scope: { kind: 'general' },
              workingDirectory: '/Users/private/General',
              projectPath: '/Users/private/Projects/example',
            },
          ],
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(JSON.stringify(projected.data)).not.toContain('/Users/private');
    expect(projected.data).toMatchObject({
      sessions: [{ sessionId: 'session-legacy', scope: 'general' }],
      totalCount: 1,
      truncated: false,
    });
  });

  it('attaches opaque projectId for project-scoped sessions and keeps paths out', () => {
    const projected = projectRemoteResponse(
      { type: 'session/list', allScopes: true },
      {
        type: 'response',
        command: 'session/list',
        success: true,
        data: {
          sessions: [
            {
              id: 'session-project',
              name: 'Piwin work',
              scope: { kind: 'project', projectPath: '/Users/private/Projects/piwin' },
              workingDirectory: '/Users/private/Projects/piwin',
              projectPath: '/Users/private/Projects/piwin',
              updatedAt: '2026-08-17T00:00:00.000Z',
              messageCount: 3,
            },
          ],
          totalCount: 1,
          truncated: false,
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    const serialized = JSON.stringify(projected.data);
    expect(serialized).not.toContain('/Users/private');
    expect(serialized).not.toContain('projectPath');
    expect(projected.data).toMatchObject({
      sessions: [
        {
          sessionId: 'session-project',
          name: 'Piwin work',
          scope: 'project',
          projectId: expect.stringMatching(/^project-[a-f0-9]{24}$/),
        },
      ],
    });
  });

  it('projects project/open onto an opaque projectId and keeps the Host path for absolute joins', () => {
    const projected = projectRemoteResponse(
      { type: 'project/open', path: '/home/host/work/app' },
      {
        type: 'response',
        command: 'project/open',
        success: true,
        data: {
          path: '/home/host/work/app',
          projectId: 'project-aaaaaaaaaaaaaaaaaaaaaaaa',
          trusted: true,
          trust: 'trusted',
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );
    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toEqual({
      projectId: 'project-aaaaaaaaaaaaaaaaaaaaaaaa',
      path: '/home/host/work/app',
      trusted: true,
      trust: 'trusted',
    });
  });

  it('keeps Host path and opaque gitRepositoryId on project/list', () => {
    const projected = projectRemoteResponse(
      { type: 'project/list' },
      {
        type: 'response',
        command: 'project/list',
        success: true,
        data: {
          projects: [
            {
              path: '/home/host/work/app',
              displayName: 'app',
              trust: 'trusted',
              lastOpenedAt: 't',
              createdAt: 'c',
              gitRepositoryId: 'abcd1234abcd1234',
              isPrimaryWorktree: true,
              currentBranch: 'main',
              gitRootPath: '/home/host/work/app',
              isCheckoutRoot: true,
              workspaceAvailability: 'missing',
            },
          ],
          worktrees: [{ gitRepositoryId: 'abcd1234abcd1234', path: '/home/host/linked', branch: 'feature', isPrimary: false }],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );
    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      projects: [
        {
          path: '/home/host/work/app',
          displayName: 'app',
          gitRepositoryId: 'abcd1234abcd1234',
          isPrimaryWorktree: true,
          currentBranch: 'main',
          gitRootPath: '/home/host/work/app',
          isCheckoutRoot: true,
          workspaceAvailability: 'missing',
        },
      ],
    });
    expect((projected.data as { worktrees?: unknown }).worktrees).toEqual([
      {
        gitRepositoryId: 'abcd1234abcd1234',
        path: '/home/host/linked',
        branch: 'feature',
        isPrimary: false,
      },
    ]);
  });
});

describe('remote models/configured projection', () => {
  it('keeps model ids and drops secret-like extras', () => {
    const projected = projectRemoteResponse(
      { type: 'models/configured' },
      {
        type: 'response',
        command: 'models/configured',
        success: true,
        data: {
          defaultProviderId: 'custom-anthropic',
          defaultModelId: 'deepseek-v4-flash',
          models: [
            {
              providerId: 'custom-anthropic',
              protocol: 'openai-compatible',
              modelId: 'deepseek-v4-flash',
              label: 'Flash',
              contextWindow: 500_000,
              maxOutputTokens: 64_000,
              apiKey: 'sk-leak',
            },
          ],
          apiKey: 'sk-root',
          baseUrl: 'http://127.0.0.1:8317/v1',
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    const serialized = JSON.stringify(projected.data);
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('8317');
    expect(serialized).not.toContain('sk-');
    expect(projected.data).toEqual({
      defaultProviderId: 'custom-anthropic',
      defaultModelId: 'deepseek-v4-flash',
      models: [
        {
          providerId: 'custom-anthropic',
          protocol: 'openai-compatible',
          modelId: 'deepseek-v4-flash',
          label: 'Flash',
          contextWindow: 500_000,
          maxOutputTokens: 64_000,
          source: 'channel',
          group: 'channel',
        },
      ],
    });
  });
});

describe('remote skills/read + tool-output projection', () => {
  const context = {
    hostInstanceId: 'host-1',
    mode: 'sdk' as const,
    capabilities: createRemoteCapabilities(),
  };

  it('keeps logical skill identity and strips nothing path-like', () => {
    const projected = projectRemoteResponse(
      { type: 'skills/read', skillId: 'executing-plans' },
      {
        type: 'response',
        command: 'skills/read',
        success: true,
        data: {
          status: 'ready',
          skillId: 'executing-plans',
          name: 'Executing Plans',
          effectiveSource: 'user',
          origin: 'unknown',
          displayRef: 'skill:executing-plans',
          content: '# Executing Plans\n\nbody',
          byteSize: 32,
          truncated: false,
          provenance: 'current-resource',
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    const serialized = JSON.stringify(projected.data);
    expect(serialized).not.toMatch(/\/Users\//);
    expect(serialized).not.toMatch(/\/home\//);
    expect(serialized).not.toMatch(/[A-Za-z]:[\\/]/);
    expect(projected.data).toMatchObject({
      status: 'ready',
      skillId: 'executing-plans',
      displayRef: 'skill:executing-plans',
      provenance: 'current-resource',
    });
  });

  it('projects typed unavailable with suggestion for skills/read', () => {
    const projected = projectRemoteResponse(
      { type: 'skills/read', skillId: 'missing-skill' },
      {
        type: 'response',
        command: 'skills/read',
        success: true,
        data: {
          status: 'unavailable',
          reason: 'skill-unresolved',
          skillId: 'missing-skill',
          displayRef: 'skill:missing-skill',
          suggestion: 'Re-sync bundled skills',
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      status: 'unavailable',
      reason: 'skill-unresolved',
      skillId: 'missing-skill',
      suggestion: 'Re-sync bundled skills',
    });
  });

  it('bounds tool snapshot output and keeps provenance', () => {
    const projected = projectRemoteResponse(
      {
        type: 'session/tool-output',
        sessionId: 'session-1',
        messageId: 'msg-1',
        toolCallId: 'tc-1',
      },
      {
        type: 'response',
        command: 'session/tool-output',
        success: true,
        data: {
          status: 'ready',
          output: '# Skill body\n\nRead by the agent.',
          truncated: false,
          redacted: false,
          provenance: 'tool-snapshot',
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      status: 'ready',
      provenance: 'tool-snapshot',
      output: expect.stringContaining('Read by the agent'),
    });
  });

  it('declares skillPreview, toolOutputRead and mediaRead capabilities', () => {
    expect(createRemoteCapabilities()).toMatchObject({
      skillPreview: true,
      toolOutputRead: true,
      mediaRead: true,
      trustedTextPreview: true,
      contextSummary: true,
      contextTelemetryVersion: 1,
      knowledgeBases: true,
    });
  });

  it('advertises the Host OS path style, not the connecting shell OS', () => {
    const caps = createRemoteCapabilities();
    expect(caps.platform === 'darwin' || caps.platform === 'linux' || caps.platform === 'win32' || caps.platform === 'other').toBe(
      true,
    );
    expect(caps.pathStyle).toBe(caps.platform === 'win32' ? 'windows' : 'posix');
  });

  it('passes media/read base64 payloads through untouched', () => {
    const context: Parameters<typeof projectRemoteResponse>[2] = {
      hostInstanceId: 'host-1',
      mode: 'sdk',
      capabilities: createRemoteCapabilities(),
      remoteMediaPaths: new Map<string, string>(),
    };
    const projected = projectRemoteResponse(
      { type: 'media/read', input: { sessionId: 'sess-1', assetId: 'asset-1' } },
      {
        type: 'response',
        command: 'media/read',
        success: true,
        data: {
          status: 'ready',
          assetId: 'asset-1',
          sessionId: 'sess-1',
          mimeType: 'image/png',
          byteSize: 4,
          base64Data: 'AQIDBA==',
        },
      },
      context,
    );
    expect(projected).toEqual({
      type: 'response',
      command: 'media/read',
      success: true,
      data: {
        status: 'ready',
        assetId: 'asset-1',
        sessionId: 'sess-1',
        mimeType: 'image/png',
        byteSize: 4,
        base64Data: 'AQIDBA==',
      },
    });
  });

  it('strips absolutePath from media/list items', () => {
    const context: Parameters<typeof projectRemoteResponse>[2] = {
      hostInstanceId: 'host-1',
      mode: 'sdk',
      capabilities: createRemoteCapabilities(),
    };
    const projected = projectRemoteResponse(
      { type: 'media/list', input: { kind: 'image' } },
      {
        type: 'response',
        command: 'media/list',
        success: true,
        data: {
          total: 1,
          items: [
            {
              assetId: 'asset-1',
              sessionId: 'sess-1',
              mimeType: 'image/png',
              byteSize: 12,
              createdAt: '2026-08-27T00:00:00.000Z',
              kind: 'image',
              prompt: 'cat',
              hasThumb: true,
              absolutePath: '/Users/me/.piwin/media/sess-1/asset-1.png',
              thumbAbsolutePath: '/Users/me/.piwin/media/sess-1/asset-1.thumb.384.webp',
            },
          ],
        },
      },
      context,
    );
    expect(projected.success).toBe(true);
    expect((projected as { data?: { items?: Array<Record<string, unknown>> } }).data?.items?.[0])
      .toEqual({
        assetId: 'asset-1',
        sessionId: 'sess-1',
        mimeType: 'image/png',
        byteSize: 12,
        createdAt: '2026-08-27T00:00:00.000Z',
        kind: 'image',
        prompt: 'cat',
        hasThumb: true,
      });
  });
});

describe('remote live generated-media projection', () => {
  it('rewrites tool/end attachment paths to remote-asset refs', () => {
    const projected = projectRemotePush({
      type: 'event',
      sessionId: 'session-1',
      event: {
        type: 'tool/end',
        toolCallId: 'call-video-1',
        isError: false,
        attachments: [
          {
            id: 'video-asset-1',
            kind: 'media',
            path: '/Users/private/.piwin/media/session-1/video-asset-1.mp4',
            mimeType: 'video/mp4',
            byteSize: 1_475_051,
            source: 'generated',
          },
        ],
      },
    });

    expect(JSON.stringify(projected)).not.toContain('/Users/private');
    expect(JSON.stringify(projected)).not.toContain('[host-path]');
    expect(projected).toMatchObject({
      type: 'event',
      sessionId: 'session-1',
      event: {
        type: 'tool/end',
        attachments: [
          {
            id: 'video-asset-1',
            kind: 'media',
            path: 'remote-asset:video-asset-1',
            mimeType: 'video/mp4',
            byteSize: 1_475_051,
            source: 'generated',
          },
        ],
      },
    });
  });
});

describe('remote transcript attachment projection', () => {
  const context = {
    hostInstanceId: 'host-1',
    mode: 'sdk' as const,
    capabilities: createRemoteCapabilities(),
    // Intentionally empty: resume must still emit remote-asset refs from
    // attachment.id so history thumbs work after a Host restart.
    remoteMediaPaths: new Map<string, string>(),
  };

  it('keeps media attachments on session/resume as remote-asset refs', () => {
    const projected = projectRemoteResponse(
      { type: 'session/resume', sessionId: 'session-1' },
      {
        type: 'response',
        command: 'session/resume',
        success: true,
        data: {
          sessionId: 'session-1',
          live: false,
          messages: [
            {
              id: 'user-1',
              role: 'user',
              text: 'why is this broken',
              createdAt: '2026-08-27T00:51:00.000Z',
              status: 'done',
              attachments: [
                {
                  id: '34a0e473-3890-445b-b71b-c54f3c259843',
                  kind: 'media',
                  path: '/Users/private/.piwin/media/session-1/34a0e473-3890-445b-b71b-c54f3c259843.jpg',
                  mimeType: 'image/jpeg',
                  byteSize: 287807,
                  source: 'paste',
                  name: 'Screenshot 2026-08-27 at 00-51-03.png',
                  contentKind: 'image',
                },
              ],
            },
          ],
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(JSON.stringify(projected.data)).not.toContain('/Users/private');
    expect(projected.data).toMatchObject({
      messages: [
        {
          id: 'user-1',
          attachmentCount: 1,
          attachments: [
            {
              id: '34a0e473-3890-445b-b71b-c54f3c259843',
              kind: 'media',
              path: 'remote-asset:34a0e473-3890-445b-b71b-c54f3c259843',
              mimeType: 'image/jpeg',
              byteSize: 287807,
              source: 'paste',
              name: 'Screenshot 2026-08-27 at 00-51-03.png',
              contentKind: 'image',
            },
          ],
        },
      ],
    });
  });

  it('keeps turn marks and the page user ordinal for remote navigation rails', () => {
    const index = projectRemoteResponse(
      {
        type: 'session/user-message-index',
        query: { sessionId: 'session-1', maximumTicks: 16 },
      },
      {
        type: 'response',
        command: 'session/user-message-index',
        success: true,
        data: {
          sessionId: 'session-1',
          revision: 'rev-1',
          totalUserMessages: 1,
          mode: 'exact',
          anchors: [
            {
              messageId: 'user-1',
              ordinal: 0,
              createdAt: '2026-10-01T00:00:00.000Z',
              preview: 'question',
              spanStartOrdinal: 0,
              spanEndOrdinal: 0,
              marks: ['artifact', 'unknown-kind', 'error'],
            },
          ],
          anchorBytes: 0,
        },
      },
      context,
    );
    if (!index.success) throw new Error(index.error);
    expect(index.data).toMatchObject({ anchors: [{ marks: ['error', 'artifact'] }] });

    const page = projectRemoteResponse(
      {
        type: 'session/transcript-page',
        query: { sessionId: 'session-1', limit: 16, maximumBytes: 256 * 1024 },
      },
      {
        type: 'response',
        command: 'session/transcript-page',
        success: true,
        data: {
          status: 'page',
          messages: [],
          page: {
            revision: 'rev-1',
            totalCount: 40,
            startIndex: 20,
            endIndex: 40,
            userOrdinalStart: 10,
            messageBytes: 2,
          },
        },
      },
      context,
    );
    if (!page.success) throw new Error(page.error);
    expect(page.data).toMatchObject({ page: { userOrdinalStart: 10 } });
  });

  it('keeps media attachments on session/transcript-page as remote-asset refs', () => {
    const projected = projectRemoteResponse(
      {
        type: 'session/transcript-page',
        query: { sessionId: 'session-1', limit: 16, maximumBytes: 256 * 1024 },
      },
      {
        type: 'response',
        command: 'session/transcript-page',
        success: true,
        data: {
          status: 'page',
          messages: [
            {
              id: 'message-older',
              role: 'assistant',
              text: 'done',
              createdAt: '2026-08-27T00:00:00.000Z',
              status: 'done',
              attachments: [
                {
                  id: 'asset-gen-1',
                  kind: 'media',
                  path: '/Users/private/.piwin/media/session-1/asset-gen-1.png',
                  mimeType: 'image/png',
                  byteSize: 1200,
                  source: 'generated',
                },
              ],
            },
          ],
          page: {
            revision: 'rev-1',
            totalCount: 1,
            startIndex: 0,
            endIndex: 1,
            messageBytes: 64,
          },
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(JSON.stringify(projected.data)).not.toContain('/Users/private');
    expect(projected.data).toMatchObject({
      messages: [
        {
          id: 'message-older',
          attachmentCount: 1,
          attachments: [
            {
              id: 'asset-gen-1',
              path: 'remote-asset:asset-gen-1',
              source: 'generated',
            },
          ],
        },
      ],
    });
  });
});

describe('remote queued-turn projection', () => {
  const context = {
    hostInstanceId: 'host-1',
    mode: 'sdk' as const,
    capabilities: createRemoteCapabilities(),
    remoteMediaPaths: new Map([['asset-1', '/Users/private/.piwin/media/asset-1.png']]),
  };

  it('restores opaque media refs without exposing Host paths', () => {
    const projected = projectRemoteResponse(
      {
        type: 'session/queued-turn-submit',
        sessionId: 'session-1',
        queuedTurnId: 'queued-1',
        userMessageId: 'user-1',
        input: { text: 'look at this' },
      },
      {
        type: 'response',
        command: 'session/queued-turn-submit',
        success: true,
        data: {
          queuedTurn: {
            queuedTurnId: 'queued-1',
            revision: 1,
            sessionId: 'session-1',
            sequence: 1,
            userMessageId: 'user-1',
            mode: 'next',
            status: 'pending',
            input: {
              text: 'look at this',
              attachments: [
                {
                  id: 'asset-1',
                  kind: 'media',
                  path: '/Users/private/.piwin/media/asset-1.png',
                  mimeType: 'image/png',
                  byteSize: 12,
                  source: 'paste',
                },
              ],
            },
            submittedAt: '2026-08-15T10:00:00.000Z',
            updatedAt: '2026-08-15T10:00:00.000Z',
          },
        },
      },
      context,
    );

    expect(projected.success).toBe(true);
    if (!projected.success) throw new Error(projected.error);
    expect(JSON.stringify(projected.data)).not.toContain('/Users/private');
    expect(projected.data).toMatchObject({
      queuedTurn: { input: { attachments: [{ path: 'remote-asset:asset-1' }] } },
    });
  });
});

describe('remote transcript tool projection', () => {
  it('keeps slim tool cards and preserves host paths in tool output', () => {
    const projected = projectRemoteResponse(
      { type: 'session/messages', sessionId: 'session-1' },
      {
        type: 'response',
        command: 'session/messages',
        success: true,
        data: {
          sessionId: 'session-1',
          messages: [
            {
              id: 'assistant-1',
              role: 'assistant',
              text: 'done',
              createdAt: '2026-08-17T00:00:00.000Z',
              status: 'done',
              tools: [
                {
                  toolCallId: 'call-1',
                  toolName: 'read',
                  status: 'done',
                  output: 'contents of /Users/private/.piwin/secret.txt',
                  runId: 'run-1',
                  presentation: {
                    kind: 'filesystem',
                    title: 'Read',
                    actionVerb: 'Read',
                    summary: 'a.ts',
                    targetPaths: ['/Users/private/Projects/example/src/a.ts'],
                  },
                },
                {
                  toolCallId: 'call-2',
                  toolName: 'bash',
                  status: 'done',
                  output: 'ok',
                  presentation: {
                    kind: 'shell',
                    title: 'bash',
                    actionVerb: 'Ran command',
                    command: 'cat /Users/private/secret.txt',
                    summary: 'cat /Users/private/secret.txt',
                  },
                },
              ],
            },
          ],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      messages: [
        {
          id: 'assistant-1',
          tools: [
            {
              toolCallId: 'call-1',
              toolName: 'read',
              status: 'done',
              runId: 'run-1',
              output: 'contents of /Users/private/.piwin/secret.txt',
              presentation: {
                kind: 'filesystem',
                title: 'Read',
                actionVerb: 'Read',
                summary: 'a.ts',
                targetPaths: ['/Users/private/Projects/example/src/a.ts'],
              },
            },
            {
              toolCallId: 'call-2',
              toolName: 'bash',
              status: 'done',
              presentation: {
                kind: 'shell',
                title: 'bash',
                actionVerb: 'Ran command',
                command: 'cat /Users/private/secret.txt',
                summary: 'cat /Users/private/secret.txt',
              },
            },
          ],
        },
      ],
    });
  });

  it('keeps a shell command summary so resume does not collapse to a bare verb', () => {
    const projected = projectRemoteResponse(
      { type: 'session/resume', sessionId: 'session-1' },
      {
        type: 'response',
        command: 'session/resume',
        success: true,
        data: {
          sessionId: 'session-1',
          live: false,
          messages: [
            {
              id: 'assistant-1',
              role: 'assistant',
              text: 'ok',
              createdAt: '2026-08-21T00:00:00.000Z',
              status: 'done',
              tools: [
                {
                  toolCallId: 'call-bash',
                  toolName: 'bash',
                  status: 'done',
                  output: 'tick 1\n',
                  presentation: {
                    kind: 'shell',
                    title: 'bash',
                    actionVerb: 'Ran command',
                    command: 'for i in $(seq 1 12); do echo tick $i; sleep 1; done',
                    summary: 'for i in $(seq 1 12); do echo tick $i; sleep 1; done',
                  },
                },
              ],
            },
          ],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(projected.data).toMatchObject({
      messages: [
        {
          tools: [
            {
              presentation: {
                kind: 'shell',
                actionVerb: 'Ran command',
                command: 'for i in $(seq 1 12); do echo tick $i; sleep 1; done',
                summary: 'for i in $(seq 1 12); do echo tick $i; sleep 1; done',
              },
            },
          ],
        },
      ],
    });
  });
});

describe('remote activity/summary projection', () => {
  it('strips Host paths and permission detail', () => {
    const projected = projectRemoteResponse(
      { type: 'activity/summary' },
      {
        type: 'response',
        command: 'activity/summary',
        success: true,
        data: {
          items: [
            {
              sessionId: 'session-1',
              runId: 'run-1',
              status: 'running',
              pendingPermission: true,
              permissionRequestId: 'perm-1',
              permissionAction: 'bash',
              detail: 'cat /Users/private/secret',
              projectPath: '/Users/private/Projects/example',
            },
          ],
          truncated: false,
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );
    expect(projected.success).toBe(true);
    if (!projected.success) {
      throw new Error(projected.error);
    }
    expect(JSON.stringify(projected.data)).not.toContain('/Users/private');
    expect(JSON.stringify(projected.data)).not.toContain('detail');
    expect(projected.data).toEqual({
      items: [
        {
          sessionId: 'session-1',
          runId: 'run-1',
          status: 'running',
          pendingPermission: true,
          permissionRequestId: 'perm-1',
          permissionAction: 'bash',
        },
      ],
      truncated: false,
    });
  });
});

describe('projectRemotePush session index', () => {
  it('keeps absolute Host paths on live tool presentation', () => {
    const projected = projectRemotePush({
      type: 'event',
      sessionId: 'session-1',
      event: {
        type: 'tool/start',
        toolCallId: 'call-1',
        toolName: 'bash',
        presentation: {
          kind: 'shell',
          title: '命令',
          command: 'ls /Users/me/Developer/piwin/docs /Users/me/Developer/piwin/docs 2>/dev/null | tail -20',
          summary: 'ls /Users/me/Developer/piwin/docs',
          targetPaths: ['/Users/me/Developer/piwin/docs'],
        },
      },
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain('/Users/me/Developer/piwin/docs');
    expect(serialized).not.toContain('[host-path]');
    expect(projected).toMatchObject({
      event: {
        presentation: {
          command:
            'ls /Users/me/Developer/piwin/docs /Users/me/Developer/piwin/docs 2>/dev/null | tail -20',
          targetPaths: ['/Users/me/Developer/piwin/docs'],
        },
      },
    });
  });

  it('projects index-updated session scope to an opaque projectId instead of [host-path]', () => {
    const projected = projectRemotePush({
      type: 'session/index-updated',
      op: 'created',
      sessionId: 'sess-1',
      session: {
        id: 'sess-1',
        name: '',
        scope: { kind: 'project', projectPath: '/Users/me/secret-project' },
        workingDirectory: '/Users/me/secret-project',
        projectPath: '/Users/me/secret-project',
        updatedAt: '2026-09-01T00:00:00.000Z',
        messageCount: 0,
      },
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain('/Users/me/secret-project');
    expect(serialized).not.toContain('[host-path]');
    expect(projected.type).toBe('session/index-updated');
    if (projected.type !== 'session/index-updated') {
      throw new Error('expected index-updated');
    }
    const session = projected.session as { projectId?: string; scope?: { projectPath?: string } };
    expect(session.projectId).toMatch(/^project-/);
    expect(session.scope?.projectPath).toBe(session.projectId);
  });
});

describe('remote host status projection', () => {
  it('keeps the No Repo locator while dropping the workspace path', () => {
    const projected = projectRemoteResponse(
      { type: 'host/status' },
      {
        type: 'response',
        command: 'host/status',
        success: true,
        data: {
          mode: 'sdk',
          ready: true,
          mock: false,
          piwinRoot: '/Users/private/.piwin',
          generalWorkspacePath: '/Users/private/.piwin/workspace',
          generalWorkspaceProjectId: 'project-0123456789abcdef01234567',
          activeSessionIds: ['session-1'],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    if (!projected.success) throw new Error(projected.error);
    const data = projected.data as Record<string, unknown>;
    expect(data['generalWorkspaceProjectId']).toBe('project-0123456789abcdef01234567');
    expect('generalWorkspacePath' in data).toBe(false);
    expect('piwinRoot' in data).toBe(false);
  });

  it('preserves mappedFrom alongside path on remote skills/list response', () => {
    const projected = projectRemoteResponse(
      { type: 'skills/list' },
      {
        type: 'response',
        command: 'skills/list',
        success: true,
        data: {
          skills: [
            {
              id: 'keep-mapped',
              name: 'keep-mapped',
              description: 'Keep',
              source: 'mapped',
              path: '/Users/private/.claude/skills/keep-mapped',
              mappedFrom: '/Users/private/.claude/skills',
              enabled: true,
            },
          ],
        },
      },
      {
        hostInstanceId: 'host-1',
        mode: 'sdk',
        capabilities: createRemoteCapabilities(),
      },
    );

    expect(projected).toMatchObject({
      success: true,
      data: {
        skills: [
          {
            id: 'keep-mapped',
            path: '/Users/private/.claude/skills/keep-mapped',
            mappedFrom: '/Users/private/.claude/skills',
          },
        ],
      },
    });
  });

  it('rewrites attachment paths on transcript/append pushes and keeps ADR 0104 attribution metadata', () => {
    const projected = projectRemotePush({
      type: 'transcript/append',
      sessionId: 'session-1',
      message: {
        id: 'msg-1',
        role: 'assistant',
        text: 'Found an image ![cat](piwin-media://asset-1)',
        createdAt: '2026-11-30T10:00:00.000Z',
        status: 'done',
        attachments: [
          {
            id: 'asset-1',
            kind: 'media',
            path: '/Users/private/.piwin/media/session-1/asset-1.jpg',
            mimeType: 'image/jpeg',
            byteSize: 42_000,
            source: 'generated',
            sourceUrl: 'https://example.com/photo',
            sourceTitle: 'Example Photo',
            caption: 'A cat on a mat',
          },
          {
            id: 'asset-2',
            kind: 'media',
            path: '/Users/private/.piwin/media/session-1/asset-2.png',
            mimeType: 'image/png',
            byteSize: 12_000,
            source: 'generated',
            sourceUrl: 'javascript:alert(1)',
          },
        ],
      },
    });

    expect(JSON.stringify(projected)).not.toContain('/Users/private');
    expect(projected).toMatchObject({
      type: 'transcript/append',
      sessionId: 'session-1',
      message: {
        id: 'msg-1',
        attachments: [
          {
            id: 'asset-1',
            path: 'remote-asset:asset-1',
            sourceUrl: 'https://example.com/photo',
            sourceTitle: 'Example Photo',
            caption: 'A cat on a mat',
          },
          {
            id: 'asset-2',
            path: 'remote-asset:asset-2',
          },
        ],
      },
    });
    const second = (
      projected as { message: { attachments: Array<Record<string, unknown>> } }
    ).message.attachments[1];
    expect(second?.sourceUrl).toBeUndefined();
  });
});
