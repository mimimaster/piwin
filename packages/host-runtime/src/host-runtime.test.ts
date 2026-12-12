import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import type { HostPush, HostRuntimeResourcesData, MediaSaveData } from '@piwin/contracts';
import { buildSettingsDomainMutations } from '@piwin/contracts';
import {
  allowNetworkFetchHost,
  allowNetworkWebSearch,
  getBashAllowlist,
  getFileWriteAllowlist,
} from '@piwin/project';
import { HostRuntime } from './host-runtime.js';
import {
  getPiwinGeneralWorkspacePath,
  getPiwinProjectsPath,
  getPiwinSessionIndexPath,
  getPiwinSessionTranscriptDatabasePath,
} from './paths.js';
import {
  getSessionRecord,
  listSessionsForProject,
  openSessionTranscriptStore,
} from '@piwin/session';

describe('HostRuntime', () => {
  it('ADR 0027: fans out pushes to multiple sinks and isolates sink errors', async () => {
    const legacyPushes: string[] = [];
    const remotePushes: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      // Explicit root: session/create persists index rows and transcripts.
      piwinRoot: await mkdtemp(join(tmpdir(), 'piwin-host-multi-sink-')),
      onPush: (message) => {
        legacyPushes.push(message.type);
      },
    });

    // Attach a second sink (the remote gateway connector seam).
    const detach = runtime.attachPushSink({
      id: 'remote-test',
      push: (message) => {
        remotePushes.push(message.type);
      },
    });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello multi-sink' },
    });
    expect(prompted, JSON.stringify(prompted)).toMatchObject({ success: true });
    await waitForPushType(legacyPushes, 'run/terminal');
    await waitForPushType(remotePushes, 'run/terminal');

    // Both sinks see the same top-level Run stream.
    expect(legacyPushes).toContain('run/updated');
    expect(legacyPushes).toContain('run/terminal');
    expect(remotePushes).toContain('run/updated');
    expect(remotePushes).toContain('run/terminal');
    expect(remotePushes).toEqual(legacyPushes);

    // Detach the remote sink; the legacy sink keeps working.
    detach();
    runtime.detachPushSink('remote-test');
    remotePushes.length = 0;
    legacyPushes.length = 0;

    const detachedPrompt = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'after detach' },
    });
    expect(detachedPrompt.success).toBe(true);
    await waitForPushType(legacyPushes, 'run/terminal');
    expect(legacyPushes).toContain('run/terminal');
    expect(remotePushes).toEqual([]);

    // The legacy sink id cannot be removed via detachPushSink.
    runtime.detachPushSink('local-sidecar');
    legacyPushes.length = 0;
    const legacyPrompt = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'legacy stays' },
    });
    expect(legacyPrompt.success).toBe(true);
    await waitForPushType(legacyPushes, 'run/terminal');
    expect(legacyPushes).toContain('run/terminal');

    await runtime.dispose();
  });

  it('handles ping and mock session prompt', async () => {
    const pushes: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: await mkdtemp(join(tmpdir(), 'piwin-host-ping-prompt-')),
      onPush: (message) => {
        pushes.push(message.type);
      },
    });

    const ping = await runtime.handleCommand({ id: '1', type: 'host/ping' });
    expect(ping.success).toBe(true);

    const created = await runtime.handleCommand({
      id: '2',
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) {
      throw new Error(created.error);
    }
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      id: '3',
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello runtime' },
    });
    expect(prompted, JSON.stringify(prompted)).toMatchObject({ success: true });
    await waitForPushType(pushes, 'run/terminal');
    expect(pushes).toContain('run/terminal');

    const resumed = await runtime.handleCommand({
      id: '4',
      type: 'session/resume',
      sessionId,
    });
    expect(resumed.success).toBe(true);
    if (resumed.success) {
      const data = resumed.data as { messages?: Array<{ role: string; text: string }> };
      expect(
        data.messages?.some((message) => message.role === 'assistant' && message.text.length > 0),
      ).toBe(true);
    }

    await runtime.dispose();
  });

  it('applies a Host-owned Run intervention through the mock backend', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-mock-intervention-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message),
    });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: `first request ${'with enough work '.repeat(80)}` },
    });
    expect(prompted.success).toBe(true);
    if (!prompted.success) throw new Error(prompted.error);
    const runId = (prompted.data as { runId: string }).runId;
    await waitForGeneration(runtime, sessionId);

    const submitted = await runtime.handleCommand({
      type: 'run/intervention-submit',
      sessionId,
      runId,
      interventionId: 'intervention-1',
      userMessageId: 'intervention-user-1',
      input: { text: 'adjust the answer' },
    });
    expect(submitted).toMatchObject({
      success: true,
      data: { intervention: { status: 'pending', revision: 1 } },
    });

    await vi.waitFor(
      () => {
        expect(
          pushes.some(
            (push) =>
              push.type === 'run/terminal' &&
              push.run.runId === runId &&
              push.run.status === 'completed',
          ),
        ).toBe(true);
      },
      { timeout: 3_000 },
    );
    const statuses = pushes
      .filter(
        (push): push is Extract<HostPush, { type: 'run/intervention-updated' }> =>
          push.type === 'run/intervention-updated' &&
          push.intervention.interventionId === 'intervention-1',
      )
      .map((push) => push.intervention.status);
    expect(statuses).toEqual(['pending', 'applying', 'applied']);

    const messages = await runtime.handleCommand({ type: 'session/messages', sessionId });
    expect(messages.success).toBe(true);
    if (!messages.success) throw new Error(messages.error);
    const interventionRow = (
      messages.data as {
        messages: Array<{
          id: string;
          instructionDelivery?: { status: string };
        }>;
      }
    ).messages.find((message) => message.id === 'intervention-user-1');
    expect(interventionRow?.instructionDelivery?.status).toBe('applied');

    await runtime.dispose();
  });

  it('installs an MCP registry draft at the canonical mcp.json path', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-mcp-registry-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const installed = await runtime.handleCommand({
      type: 'mcp/registry-install-draft',
      serverId: 'memory',
      draft: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
    });
    expect(installed.success).toBe(true);

    const configPath = join(rootDir, 'mcp.json');
    expect((await stat(configPath)).isFile()).toBe(true);
    const raw = await readFile(configPath, 'utf8');
    expect(raw).toContain('server-memory');

    const loaded = await runtime.handleCommand({ type: 'mcp/get' });
    expect(loaded.success).toBe(true);
    if (!loaded.success) throw new Error(loaded.error);
    expect(
      (loaded.data as { document: { mcpServers: Record<string, unknown> } }).document.mcpServers,
    ).toHaveProperty('memory');

    await runtime.dispose();
  });

  it('saves media via IPC; text-only primary path-injects and never dumps base64', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-media-'));
    const textDeltas: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event' && message.event.type === 'message/text_delta') {
          textDeltas.push(message.event.delta);
        }
      },
    });

    const created = await runtime.handleCommand({
      id: 'create',
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) {
      throw new Error(created.error);
    }
    const sessionId = (created.data as { sessionId: string }).sessionId;

    // 1x1 PNG
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const saved = await runtime.handleCommand({
      id: 'media',
      type: 'media/save',
      input: {
        sessionId,
        mimeType: 'image/png',
        source: 'paste',
        base64Data: pngBase64,
      },
    });
    expect(saved.success).toBe(true);
    if (!saved.success) {
      throw new Error(saved.error);
    }
    const asset = (saved.data as MediaSaveData).asset;
    expect(asset.absolutePath.startsWith(join(rootDir, 'media'))).toBe(true);
    const fileBytes = await readFile(asset.absolutePath);
    expect(fileBytes.byteLength).toBeGreaterThan(0);

    const prompted = await runtime.handleCommand({
      id: 'prompt',
      type: 'session/prompt',
      sessionId,
      input: {
        text: 'look at this',
        attachments: [
          {
            id: asset.id,
            kind: 'media',
            path: asset.absolutePath,
            mimeType: asset.mimeType,
            byteSize: asset.byteSize,
            source: 'paste',
          },
        ],
      },
    });
    expect(prompted.success).toBe(true);
    // No default model input → text-only → path inject fallback (no ImageContent).
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const joinedSoFar = textDeltas.join('');
      if (joinedSoFar.includes('<attached_image') && joinedSoFar.includes(asset.absolutePath)) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const joined = textDeltas.join('');
    expect(joined).toContain('look at this');
    expect(joined).toContain('<attached_image');
    expect(joined).toContain(asset.absolutePath);
    expect(joined).not.toContain(pngBase64);

    await runtime.dispose();
  });

  it('saves media for a cold durable session before the next prompt wakes it', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-cold-media-'));
    const sessionId = await seedColdPromptSession(rootDir);
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    expect(residencyOf(runtime).getResidency(sessionId)).toBe('cold');

    const saved = await runtime.handleCommand({
      type: 'media/save',
      input: {
        sessionId,
        mimeType: 'image/png',
        source: 'paste',
        base64Data:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      },
    });

    expect(saved.success).toBe(true);
    if (!saved.success) throw new Error(saved.error);
    const asset = (saved.data as MediaSaveData).asset;
    expect(asset.sessionId).toBe(sessionId);
    expect(await readFile(asset.absolutePath)).not.toHaveLength(0);

    await runtime.dispose();
  });

  it('keeps media attachments for multimodal primary (no path inject in text)', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-media-vision-'));
    const { savePiwinConfig, createDefaultPiwinConfig } = await import('./config-store.js');
    const config = createDefaultPiwinConfig();
    config.providers = [
      {
        id: 'vision-p',
        protocol: 'openai-compatible',
        name: 'Vision',
        baseUrl: 'https://example.test/v1',
        models: [{ id: 'vision-m', input: ['text', 'image'] }],
      },
    ];
    config.defaultProviderId = 'vision-p';
    config.defaultModelId = 'vision-m';
    await savePiwinConfig(config, rootDir);

    const textDeltas: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event' && message.event.type === 'message/text_delta') {
          textDeltas.push(message.event.delta);
        }
      },
    });

    const created = await runtime.handleCommand({
      id: 'create',
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const saved = await runtime.handleCommand({
      id: 'media',
      type: 'media/save',
      input: {
        sessionId,
        mimeType: 'image/png',
        source: 'paste',
        base64Data: pngBase64,
      },
    });
    expect(saved.success).toBe(true);
    if (!saved.success) throw new Error(saved.error);
    const asset = (saved.data as MediaSaveData).asset;

    const prompted = await runtime.handleCommand({
      id: 'prompt',
      type: 'session/prompt',
      sessionId,
      input: {
        text: 'look at this vision',
        attachments: [
          {
            id: asset.id,
            kind: 'media',
            path: asset.absolutePath,
            mimeType: asset.mimeType,
            byteSize: asset.byteSize,
            source: 'paste',
          },
        ],
      },
    });
    expect(prompted.success).toBe(true);
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (textDeltas.join('').includes('look at this vision')) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const joined = textDeltas.join('');
    expect(joined).toContain('look at this vision');
    // Multimodal: path not injected into text; adapter would load ImageContent (mock keeps attachments).
    expect(joined).not.toContain('<attached_image');
    expect(joined).not.toContain(pngBase64);

    await runtime.dispose();
  });

  it('extracts text attachments into the model prompt and keeps paths out of text', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-text-attachment-'));
    const textDeltas: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event' && message.event.type === 'message/text_delta') {
          textDeltas.push(message.event.delta);
        }
      },
    });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const sourceText = 'const answer = 42;';
    const saved = await runtime.handleCommand({
      type: 'media/save',
      input: {
        sessionId,
        mimeType: 'text/typescript',
        name: 'answer.ts',
        contentKind: 'text',
        source: 'file-picker',
        base64Data: Buffer.from(sourceText).toString('base64'),
      },
    });
    expect(saved.success).toBe(true);
    if (!saved.success) throw new Error(saved.error);
    const asset = (saved.data as MediaSaveData).asset;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: {
        text: 'Review this file',
        attachments: [
          {
            id: asset.id,
            kind: 'media',
            path: asset.absolutePath,
            mimeType: asset.mimeType,
            ...(asset.name === undefined ? {} : { name: asset.name }),
            ...(asset.contentKind === undefined ? {} : { contentKind: asset.contentKind }),
            byteSize: asset.byteSize,
            source: 'file-picker',
          },
        ],
      },
    });
    expect(prompted.success).toBe(true);
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (textDeltas.join('').includes(sourceText)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const joined = textDeltas.join('');
    expect(joined).toContain('Review this file');
    expect(joined).toContain('[attached file: answer.ts]');
    expect(joined).toContain(sourceText);
    expect(joined).not.toContain(asset.absolutePath);

    await runtime.dispose();
  });

  it('rejects media attachments outside the media root', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-media-deny-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const created = await runtime.handleCommand({
      id: 'create',
      type: 'session/create',
      input: { projectPath: '/tmp/project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) {
      throw new Error(created.error);
    }
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      id: 'prompt',
      type: 'session/prompt',
      sessionId,
      input: {
        text: 'evil',
        attachments: [
          {
            id: 'x',
            kind: 'media',
            path: '/etc/passwd',
            mimeType: 'image/png',
            byteSize: 12,
            source: 'paste',
          },
        ],
      },
    });
    expect(prompted.success).toBe(false);
    if (prompted.success) {
      throw new Error('expected path escape rejection');
    }
    expect(prompted.error).toMatch(/media root|escapes/i);

    await runtime.dispose();
  });

  it('requestPermission emits and resolves via permission/resolve', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-perm-'));
    let seenRequestId: string | null = null;
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'permission/request') {
          seenRequestId = message.requestId;
          void runtime.handleCommand({
            id: 'resolve',
            type: 'permission/resolve',
            requestId: message.requestId,
            decision: 'allow',
          });
        }
      },
    });

    const decision = await runtime.requestPermission({
      sessionId: 'sess-1',
      action: 'network:web_search',
      detail: 'piwin',
      defaultDecision: 'ask',
    });
    expect(decision).toBe('allow');
    expect(seenRequestId).toBeTruthy();
    await runtime.dispose();
  });

  it('denies a pending permission when its run signal is aborted', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-perm-abort-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        pushes.push(message);
      },
    });
    const abortController = new AbortController();
    const decisionPromise = runtime.requestPermission({
      sessionId: 'sess-abort',
      action: 'mcp:tool-call',
      detail: 'fixture/ping',
      defaultDecision: 'ask',
      signal: abortController.signal,
    });

    abortController.abort();

    await expect(decisionPromise).resolves.toBe('deny');
    expect(
      pushes.some(
        (message) => message.type === 'permission/resolved' && message.decision === 'deny',
      ),
    ).toBe(true);
    await runtime.dispose();
  });

  it('fails permission/resolve when the request is unknown', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-perm-unknown-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const resolved = await runtime.handleCommand({
      type: 'permission/resolve',
      requestId: 'missing',
      decision: 'allow',
    });
    expect(resolved.success).toBe(false);
    await runtime.dispose();
  });

  it('skills/list returns array and set_enabled updates config', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-skills-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const listed = await runtime.handleCommand({ id: 's1', type: 'skills/list' });
    expect(listed.success).toBe(true);
    if (!listed.success) {
      throw new Error(listed.error);
    }
    const skills = (listed.data as { skills: Array<{ id: string }> }).skills;
    expect(Array.isArray(skills)).toBe(true);

    const userSkillDir = join(rootDir, 'skills', 'my-notes');
    await mkdir(userSkillDir, { recursive: true });
    await writeFile(
      join(userSkillDir, 'SKILL.md'),
      '---\nname: my-notes\ndescription: Personal\n---\n# Notes\n',
      'utf8',
    );

    const toggled = await runtime.handleCommand({
      id: 's2',
      type: 'skills/set_enabled',
      skillId: 'my-notes',
      enabled: false,
    });
    expect(toggled.success).toBe(true);
    if (!toggled.success) {
      throw new Error(toggled.error);
    }
    const disabledIds = (toggled.data as { disabledIds: string[] }).disabledIds;
    expect(disabledIds).toContain('my-notes');

    const mcp = await runtime.handleCommand({ id: 'm1', type: 'mcp/get' });
    expect(mcp.success).toBe(true);
    if (!mcp.success) {
      throw new Error(mcp.error);
    }
    expect((mcp.data as { document: { mcpServers: unknown } }).document.mcpServers).toEqual({});

    await runtime.dispose();
  });

  it('extensions/list installs bundled path-guard and set_enabled persists', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const listed = await runtime.handleCommand({ id: 'e1', type: 'extensions/list' });
    expect(listed.success).toBe(true);
    if (!listed.success) {
      throw new Error(listed.error);
    }
    const extensions = (listed.data as { extensions: Array<{ id: string }> }).extensions;
    expect(extensions.some((item) => item.id === 'path-guard')).toBe(true);

    const toggled = await runtime.handleCommand({
      id: 'e2',
      type: 'extensions/set_enabled',
      extensionId: 'path-guard',
      enabled: false,
    });
    expect(toggled.success).toBe(true);
    if (!toggled.success) {
      throw new Error(toggled.error);
    }
    expect((toggled.data as { disabledIds: string[] }).disabledIds).toContain('path-guard');

    const listedAgain = await runtime.handleCommand({ id: 'e3', type: 'extensions/list' });
    expect(listedAgain.success).toBe(true);
    if (!listedAgain.success) {
      throw new Error(listedAgain.error);
    }
    const pathGuard = (
      listedAgain.data as { extensions: Array<{ id: string; enabled: boolean }> }
    ).extensions.find((item) => item.id === 'path-guard');
    expect(pathGuard?.enabled).toBe(false);

    const validated = await runtime.handleCommand({
      id: 'm2',
      type: 'mcp/validate',
      document: {
        mcpServers: {
          memory: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
        },
      },
    });
    expect(validated.success).toBe(true);
    if (!validated.success) {
      throw new Error(validated.error);
    }
    expect((validated.data as { valid: boolean }).valid).toBe(true);

    await runtime.dispose();
  });

  it('stages a managed extension inactive, then applies it to the live session', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-managed-'));
    const sourceDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-source-'));
    const sourcePath = join(sourceDir, 'managed.ts');
    await writeFile(sourcePath, 'export default function managed() {}\n', 'utf8');
    const pushTypes: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushTypes.push(message.type),
    });

    const installed = await runtime.handleCommand({
      type: 'extensions/install',
      source: { kind: 'local', path: sourcePath },
    });
    expect(installed.success).toBe(true);
    if (!installed.success) throw new Error(installed.error);
    expect(
      (installed.data as { configuredEnabled: boolean; contentRevision: string }).configuredEnabled,
    ).toBe(false);

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/managed-extension-project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    await runtime.ensureLiveSession(sessionId);
    await waitForGeneration(runtime, sessionId);

    const enabled = await runtime.handleCommand({
      type: 'extensions/set_enabled',
      extensionId: 'managed',
      enabled: true,
    });
    expect(enabled.success).toBe(true);
    if (!enabled.success) throw new Error(enabled.error);
    expect((enabled.data as { managed: boolean }).managed).toBe(true);

    const applied = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId,
      when: 'now',
    });
    expect(
      applied.success,
      applied.type === 'response' && !applied.success ? applied.error : undefined,
    ).toBe(true);
    if (!applied.success) throw new Error(applied.error);
    expect((applied.data as { state: string }).state).toBe('active');
    expect(pushTypes).toContain('extension/catalog-updated');
    expect(pushTypes).toContain('extension/deployment-updated');

    const listed = await runtime.handleCommand({ type: 'extensions/list' });
    expect(listed.success).toBe(true);
    if (!listed.success) throw new Error(listed.error);
    const managed = (
      listed.data as { extensions: Array<{ id: string; enabled: boolean; managed?: boolean }> }
    ).extensions.find((extension) => extension.id === 'managed');
    expect(managed).toMatchObject({ id: 'managed', enabled: true, managed: true });

    await runtime.dispose();
  });

  it('extensions/apply quick-ACKs waiting-current-run and completes after the run ends', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-wait-'));
    const sourceDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-wait-src-'));
    const sourcePath = join(sourceDir, 'wait-ext.ts');
    await writeFile(sourcePath, 'export default function waitExt() {}\n', 'utf8');
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      testFixture: 'hang-until-abort',
      onPush: (message) => pushes.push(message),
    });

    const installed = await runtime.handleCommand({
      type: 'extensions/install',
      source: { kind: 'local', path: sourcePath },
    });
    expect(installed.success).toBe(true);
    if (!installed.success) throw new Error(installed.error);
    const enabled = await runtime.handleCommand({
      type: 'extensions/set_enabled',
      extensionId: 'wait-ext',
      enabled: true,
    });
    expect(enabled.success).toBe(true);
    if (!enabled.success) throw new Error(enabled.error);

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/wait-ext-project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'start a long run' },
    });
    expect(prompted.success).toBe(true);
    if (!prompted.success) throw new Error(prompted.error);
    const runId = (prompted.data as { runId: string }).runId;
    await waitForGeneration(runtime, sessionId);

    // The hanging fixture run keeps the session live. Its generation carries
    // the config-derived settings revision; Desktop passes the same value when
    // the revision is known, and Host resolves it from the live status.
    const { loadPiwinConfig } = await import('./config-store.js');
    const { createSettingsSnapshot } = await import('./settings/settings-service.js');
    const expectedSettingsRevision = createSettingsSnapshot(
      await loadPiwinConfig(rootDir),
    ).runtimeRevision;

    // The run is still in flight; the apply must return immediately with a
    // durable waiting state instead of hanging on the 45s dispatcher deadline.
    const applyStartedAt = Date.now();
    const applied = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId,
      when: 'after-current-run',
      expectedSettingsRevision,
      deploymentId: 'wait-deployment-1',
    });
    expect(
      applied.success,
      applied.type === 'response' && !applied.success ? applied.error : undefined,
    ).toBe(true);
    if (!applied.success) throw new Error(applied.error);
    expect(applied.data).toMatchObject({
      deploymentId: 'wait-deployment-1',
      state: 'waiting-current-run',
    });
    expect(Date.now() - applyStartedAt).toBeLessThan(10_000);

    // Re-ACK the same deployment id instead of starting a conflicting apply.
    const reApplied = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId,
      when: 'after-current-run',
      expectedSettingsRevision,
      deploymentId: 'wait-deployment-1',
    });
    expect(reApplied.success).toBe(true);
    if (!reApplied.success) throw new Error(reApplied.error);
    expect((reApplied.data as { state: string }).state).toBe('waiting-current-run');

    // A different deployment while one is in flight must conflict explicitly
    // (durable mutation serialization), not overlap in the background.
    const conflicting = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId,
      when: 'after-current-run',
      expectedSettingsRevision,
      deploymentId: 'wait-deployment-2',
    });
    expect(conflicting.success).toBe(false);
    expect(
      conflicting.type === 'response' && !conflicting.success ? conflicting.error : '',
    ).toMatch(/extension-deployment-in-progress/);

    // Ending the run lets the background continuation finish and publish a
    // terminal deployment phase through the existing deployment push. The
    // hang-until-abort fixture never admits the session to the residency
    // controller, so the replacement itself can end in a clean failed
    // deployment here — the invariant under test is that the background
    // lifecycle reaches a *terminal* durable state instead of silently dying.
    const aborted = await runtime.handleCommand({ type: 'session/abort', sessionId, runId });
    expect(aborted.success).toBe(true);

    const terminalPhases = new Set([
      'active',
      'failed',
      'rolled-back',
      'restart-required',
      'superseded',
    ]);
    let terminalPush: HostPush | undefined;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      terminalPush = pushes.find(
        (push) =>
          push.type === 'extension/deployment-updated' &&
          push.deployment.deploymentId === 'wait-deployment-1' &&
          terminalPhases.has(push.deployment.phase),
      );
      if (terminalPush) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(terminalPush).toBeDefined();
    if (terminalPush?.type !== 'extension/deployment-updated') {
      throw new Error('expected a deployment push');
    }
    expect(terminalPhases.has(terminalPush.deployment.phase)).toBe(true);

    await runtime.dispose();
  });

  it('recovers an interrupted in-flight extension deployment at startup', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-recover-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    // A deployment left in-flight by a Host process that no longer exists:
    // its background continuation was memory-only and died with the process.
    await store.writeDeployment({
      deploymentId: 'interrupted-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });

    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message),
    });

    // Startup recovery must terminalize the leftover record instead of
    // leaving it permanently in-flight.
    let recovered = await store.readDeployment('interrupted-deployment-1');
    for (
      let attempt = 0;
      attempt < 200 && recovered?.phase === 'waiting-current-run';
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recovered = await store.readDeployment('interrupted-deployment-1');
    }
    expect(recovered?.phase).toBe('active');

    // A same-id retry must reach the terminal state, not re-ACK
    // waiting-current-run forever.
    const reApplied = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId: 'ghost-session',
      when: 'after-current-run',
      deploymentId: 'interrupted-deployment-1',
    });
    expect(reApplied.success).toBe(true);
    if (!reApplied.success) throw new Error(reApplied.error);
    expect((reApplied.data as { state: string }).state).toBe('active');

    expect(
      pushes.some(
        (push) =>
          push.type === 'extension/deployment-updated' &&
          push.deployment.deploymentId === 'interrupted-deployment-1' &&
          push.deployment.phase === 'active',
      ),
    ).toBe(true);

    await runtime.dispose();
  });

  it('marks an interrupted deployment superseded when its registry revision is stale', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-supersede-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'stale-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: 'rev-that-is-no-longer-current',
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    let recovered = await store.readDeployment('stale-deployment-1');
    for (
      let attempt = 0;
      attempt < 200 && recovered?.phase === 'waiting-current-run';
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recovered = await store.readDeployment('stale-deployment-1');
    }
    expect(recovered?.phase).toBe('superseded');
    expect(recovered?.error).toMatch(/registry revision/i);

    const retried = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId: 'ghost-session',
      when: 'after-current-run',
      deploymentId: 'stale-deployment-1',
    });
    expect(retried.success).toBe(false);
    expect(retried.type === 'response' && !retried.success ? retried.error : '').toMatch(
      /extension-deployment-superseded/,
    );
    expect((await store.readDeployment('stale-deployment-1'))?.phase).toBe('superseded');

    await runtime.dispose();
  });

  it('does not rewrite a recovered terminal deployment on a later Host start', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-recover-idempotent-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'idempotent-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });

    const first = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    let recovered = await store.readDeployment('idempotent-deployment-1');
    for (let attempt = 0; attempt < 200 && recovered?.phase !== 'active'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recovered = await store.readDeployment('idempotent-deployment-1');
    }
    expect(recovered?.phase).toBe('active');
    const firstUpdatedAt = recovered?.updatedAt;
    await first.dispose();

    const secondPushes: HostPush[] = [];
    const second = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => secondPushes.push(message),
    });
    const reAck = await second.handleCommand({
      type: 'extensions/apply',
      sessionId: 'ghost-session',
      when: 'after-current-run',
      deploymentId: 'idempotent-deployment-1',
    });
    expect(reAck.success).toBe(true);
    const afterSecond = await store.readDeployment('idempotent-deployment-1');
    expect(afterSecond?.phase).toBe('active');
    expect(afterSecond?.updatedAt).toBe(firstUpdatedAt);
    expect(
      secondPushes.some(
        (push) =>
          push.type === 'extension/deployment-updated' &&
          push.deployment.deploymentId === 'idempotent-deployment-1',
      ),
    ).toBe(false);
    await second.dispose();
  });

  it('fails closed on a new apply when startup recovery cannot read the journal', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-recover-fail-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'interrupted-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });
    await writeFile(
      join(rootDir, 'extensions', 'deployments', 'corrupt.json'),
      '{not-a-deployment}\n',
      'utf8',
    );

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });
    const applied = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId: 'ghost-session',
      when: 'now',
      deploymentId: 'fresh-deployment-1',
    });
    expect(applied.success).toBe(false);
    expect(applied.type === 'response' && !applied.success ? applied.error : '').toMatch(
      /extension-deployment-recovery-failed/,
    );
    expect((await store.readDeployment('interrupted-deployment-1'))?.phase).toBe(
      'waiting-current-run',
    );

    await runtime.dispose();
  });

  it('fails closed on a new apply when a recovery terminalization cannot be persisted', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-recover-write-fail-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'interrupted-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });
    // Journal stays readable but its terminal write fails: recovery must not
    // report success, otherwise a later apply trusts an in-flight record.
    const deploymentsDir = join(rootDir, 'extensions', 'deployments');
    await chmod(deploymentsDir, 0o500);

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });
    try {
      const applied = await runtime.handleCommand({
        type: 'extensions/apply',
        sessionId: 'ghost-session',
        when: 'now',
        deploymentId: 'fresh-deployment-1',
      });
      expect(applied.success).toBe(false);
      expect(applied.type === 'response' && !applied.success ? applied.error : '').toMatch(
        /extension-deployment-recovery-failed/,
      );
    } finally {
      await chmod(deploymentsDir, 0o700);
      await runtime.dispose();
    }
    expect((await store.readDeployment('interrupted-deployment-1'))?.phase).toBe(
      'waiting-current-run',
    );
  });

  it('fails closed on registry mutations while startup recovery is unusable', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-recover-mutation-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'interrupted-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });
    await writeFile(
      join(rootDir, 'extensions', 'deployments', 'corrupt.json'),
      '{not-a-deployment}\n',
      'utf8',
    );

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });
    // Recovery compares each leftover against the registry revision it read.
    // A registry mutation that races that comparison would make the decision
    // stale, so mutations wait for recovery and inherit its failure.
    const setEnabled = await runtime.handleCommand({
      type: 'extensions/set_enabled',
      extensionId: 'path-guard',
      enabled: true,
    });
    expect(setEnabled.success).toBe(false);
    expect(setEnabled.type === 'response' && !setEnabled.success ? setEnabled.error : '').toMatch(
      /extension-deployment-recovery-failed/,
    );

    const listed = await runtime.handleCommand({ type: 'extensions/list' });
    expect(listed.success).toBe(true);

    await runtime.dispose();
  });

  it('rejects the same deployment id claimed by a different session', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-session-conflict-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'shared-deployment-1',
      sessionId: 'session-a',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });
    let recovered = await store.readDeployment('shared-deployment-1');
    for (
      let attempt = 0;
      attempt < 200 && recovered?.phase === 'waiting-current-run';
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recovered = await store.readDeployment('shared-deployment-1');
    }
    expect(recovered?.phase).toBe('active');

    const conflicting = await runtime.handleCommand({
      type: 'extensions/apply',
      sessionId: 'session-b',
      when: 'now',
      deploymentId: 'shared-deployment-1',
    });
    expect(conflicting.success).toBe(false);
    expect(
      conflicting.type === 'response' && !conflicting.success ? conflicting.error : '',
    ).toMatch(/extension-deployment-session-conflict/);
    const journal = await store.readDeployment('shared-deployment-1');
    expect(journal?.sessionId).toBe('session-a');
    expect(journal?.phase).toBe('active');

    await runtime.dispose();
  });

  it('keeps a persisted terminal phase when the deployment push sink throws', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-ext-push-fail-'));
    const { createExtensionRevisionStore } = await import('@piwin/extensions');
    const store = createExtensionRevisionStore(rootDir);
    const registry = await store.readRegistry();
    const now = new Date().toISOString();
    await store.writeDeployment({
      deploymentId: 'push-fail-deployment-1',
      sessionId: 'ghost-session',
      targetRegistryRevision: registry.revision,
      when: 'after-current-run',
      phase: 'waiting-current-run',
      createdAt: now,
      updatedAt: now,
    });

    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'extension/deployment-updated') {
          throw new Error('sink exploded');
        }
      },
    });

    let recovered = await store.readDeployment('push-fail-deployment-1');
    for (
      let attempt = 0;
      attempt < 200 && recovered?.phase === 'waiting-current-run';
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      recovered = await store.readDeployment('push-fail-deployment-1');
    }
    expect(recovered?.phase).toBe('active');

    await runtime.dispose();
  });

  it('git/status returns repository snapshot for this repo', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-git-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    // Use the monorepo path (this workspace is a git repo).
    const projectPath = process.cwd().includes('packages/agent-host')
      ? join(process.cwd(), '../..')
      : process.cwd();

    const status = await runtime.handleCommand({
      id: 'g1',
      type: 'git/status',
      projectPath,
    });
    expect(status.success).toBe(true);
    if (!status.success) {
      throw new Error(status.error);
    }
    const snapshot = (status.data as { snapshot: { repository: { isRepository: boolean } } })
      .snapshot;
    expect(snapshot.repository.isRepository).toBe(true);

    const graph = await runtime.handleCommand({
      id: 'g2',
      type: 'git/log-graph',
      projectPath,
      limit: 5,
    });
    expect(graph.success).toBe(true);
    if (!graph.success) {
      throw new Error(graph.error);
    }
    const nodes = (graph.data as { graph: { nodes: unknown[] } }).graph.nodes;
    expect(Array.isArray(nodes)).toBe(true);

    await runtime.dispose();
  });

  it('git/branch-list returns local branches for this repo', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-git-branches-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const projectPath = process.cwd().includes('packages/agent-host')
      ? join(process.cwd(), '../..')
      : process.cwd();

    const listed = await runtime.handleCommand({
      id: 'g-branches',
      type: 'git/branch-list',
      projectPath,
      limit: 20,
    });
    expect(listed.success).toBe(true);
    if (!listed.success) {
      throw new Error(listed.error);
    }
    const branches = (listed.data as { branches: { branches: Array<{ name: string }> } }).branches;
    expect(Array.isArray(branches.branches)).toBe(true);
    expect(branches.branches.length).toBeGreaterThan(0);

    await runtime.dispose();
  });

  it('persists transcript and hydrates on resume across runtime instances', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-transcript-'));
    const runtimeA = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const created = await runtimeA.handleCommand({
      id: 'create',
      type: 'session/create',
      input: { projectPath: '/tmp/resume-project', sessionName: 'resume-demo' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtimeA.handleCommand({
      id: 'prompt',
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello after create' },
    });
    expect(prompted.success).toBe(true);
    await waitForContextUsage(runtimeA, sessionId);
    await runtimeA.dispose();

    const runtimeB = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });
    const resumed = await runtimeB.handleCommand({
      id: 'resume',
      type: 'session/resume',
      sessionId,
    });
    expect(resumed.success).toBe(true);
    if (!resumed.success) throw new Error(resumed.error);
    const data = resumed.data as {
      sessionId: string;
      live: boolean;
      messages: Array<{ text: string; role: string }>;
      contextUsage?: { totalTokens?: number; source?: string };
    };
    expect(data.sessionId).toBe(sessionId);
    // ADR 0040 §1: resume is a durable read. A fresh Host instance holds no
    // live handle, so a cold resume reports live:false and still hydrates the
    // bounded transcript page; the next prompt transparently activates.
    expect(data.live).toBe(false);
    expect(data.messages.some((message) => message.role === 'user')).toBe(true);
    expect(data.messages.some((message) => message.text.includes('hello after create'))).toBe(true);
    expect(data.contextUsage?.totalTokens).toBeGreaterThan(0);
    expect(data.contextUsage?.source).toBe('host-estimate');

    // Cold prompt activates a runtime for the stable product session id and
    // injects bounded product history once before provider execution.
    const coldPrompt = await runtimeB.handleCommand({
      id: 'cold-prompt',
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello after resume' },
    });
    expect(coldPrompt.success).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 80));

    const listed = await runtimeB.handleCommand({
      id: 'msgs',
      type: 'session/messages',
      sessionId,
    });
    expect(listed.success).toBe(true);
    await runtimeB.dispose();
  });

  it('cold resume stays a durable read and never allocates a runtime', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-cold-resume-'));
    const runtimeA = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const sessionIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const created = await runtimeA.handleCommand({
        id: `create-${index}`,
        type: 'session/create',
        input: { projectPath: `/tmp/browse-${index}` },
      });
      expect(created.success).toBe(true);
      if (!created.success) throw new Error(created.error);
      sessionIds.push((created.data as { sessionId: string }).sessionId);
    }
    await runtimeA.dispose();

    // Browsing sessions in a fresh Host must not create Agent runtimes.
    const runtimeB = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    for (const sessionId of sessionIds) {
      const resumed = await runtimeB.handleCommand({
        type: 'session/resume',
        sessionId,
      });
      expect(resumed.success).toBe(true);
      if (!resumed.success) throw new Error(resumed.error);
      const data = resumed.data as { live: boolean; sessionId: string };
      expect(data.sessionId).toBe(sessionId);
      expect(data.live).toBe(false);
    }
    // Resuming many sessions left no live handles: a steer on any cold
    // session must fail as not-live instead of executing.
    const steer = await runtimeB.handleCommand({
      type: 'session/steer',
      sessionId: sessionIds[0] as string,
      message: 'ignored',
    });
    expect(steer.success).toBe(false);
    await runtimeB.dispose();
  });

  it('cold prompt with native copies replays context without text history injection', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-cold-replay-'));
    const sessionId = await seedColdPromptSession(rootDir);

    const runtimeB = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const resumed = await runtimeB.handleCommand({ type: 'session/resume', sessionId });
    expect(resumed.success).toBe(true);
    if (!resumed.success) throw new Error(resumed.error);
    expect((resumed.data as { live: boolean }).live).toBe(false);

    const helper = coldPromptHelpers(runtimeB, sessionId);
    const assistantCountAfterResume = helper.assistantCount(await helper.readMessages());

    // Native copies exist, so cold activation replays them into the backend
    // and the text-injection marker must never appear.
    const coldPrompt = await runtimeB.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'second question' },
    });
    expect(coldPrompt.success).toBe(true);
    const coldAssistantText = await helper.waitForAssistant(
      assistantCountAfterResume + 1,
      (text) => text.length > 0,
    );
    expect(coldAssistantText).not.toContain('[piwin-product-history]');
    await runtimeB.dispose();
  });

  it('cold prompt injects bounded text history once when native copies are absent', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-cold-prompt-'));
    const sessionId = await seedColdPromptSession(rootDir);

    // Simulate a pre-S1 legacy transcript: rows exist, native copies do not.
    const legacyDb = new DatabaseSync(getPiwinSessionTranscriptDatabasePath(rootDir, sessionId));
    legacyDb.exec('DELETE FROM native_entry;');
    legacyDb.close();

    const runtimeB = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const resumed = await runtimeB.handleCommand({ type: 'session/resume', sessionId });
    expect(resumed.success).toBe(true);
    if (!resumed.success) throw new Error(resumed.error);
    expect((resumed.data as { live: boolean }).live).toBe(false);

    const helper = coldPromptHelpers(runtimeB, sessionId);
    const assistantCountAfterResume = helper.assistantCount(await helper.readMessages());

    // First turn on the reconstructed generation receives product history once.
    const coldPrompt = await runtimeB.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'second question' },
    });
    expect(coldPrompt.success).toBe(true);
    const coldAssistantText = await helper.waitForAssistant(assistantCountAfterResume + 1, (text) =>
      text.includes('[piwin-product-history]'),
    );
    expect(coldAssistantText).toContain('[piwin-product-history]');

    // Second turn reuses the backend's own context; history is not duplicated.
    const assistantCountAfterCold = helper.assistantCount(await helper.readMessages());
    const secondPrompt = await runtimeB.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'third question' },
    });
    expect(secondPrompt.success).toBe(true);
    const secondAssistantText = await helper.waitForAssistant(
      assistantCountAfterCold + 1,
      (text) => text.length > 0,
    );
    expect(secondAssistantText).not.toContain('[piwin-product-history]');
    await runtimeB.dispose();
  });

  it('suspends an idle runtime with a full cleanup transaction (ADR 0040 §6)', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-suspend-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/suspend-project', sessionName: 'suspend-demo' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello before suspension' },
    });
    expect(prompted.success).toBe(true);
    await waitForPushType([], 'run/terminal').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 80));

    const residency = residencyOf(runtime);
    const generationId = generationOf(runtime, sessionId);
    expect(residency.getResidency(sessionId)).toBe('resident-idle');

    // The controller keeps capacity reserved until the full Host suspension
    // transaction (flush, backend drop, map cleanup) has completed.
    expect(await residency.requestSuspend(sessionId, generationId, 'manual')).toBe(true);

    // The cleanup transaction is async; poll until the host handle is gone.
    let liveAfterSuspend = true;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const resumed = await runtime.handleCommand({ type: 'session/resume', sessionId });
      expect(resumed.success).toBe(true);
      if (!resumed.success) throw new Error(resumed.error);
      liveAfterSuspend = (resumed.data as { live: boolean }).live;
      if (!liveAfterSuspend) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(liveAfterSuspend).toBe(false);
    expect(residency.getResidency(sessionId)).toBe('cold');
    // Late control requests on a cold session fail closed.
    const steer = await runtime.handleCommand({
      type: 'session/steer',
      sessionId,
      message: 'ignored',
    });
    expect(steer.success).toBe(false);

    // Cold re-prompt reconstructs a fresh generation and keeps durable history.
    const reprompt = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello after suspension' },
    });
    expect(reprompt.success).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const messages = await runtime.handleCommand({ type: 'session/messages', sessionId });
    expect(messages.success).toBe(true);
    if (!messages.success) throw new Error(messages.error);
    const rows = (messages.data as { messages: Array<{ role: string; text: string }> }).messages;
    expect(rows.some((row) => row.role === 'user' && row.text === 'hello before suspension')).toBe(
      true,
    );
    expect(rows.some((row) => row.text.includes('hello after suspension'))).toBe(true);
    await runtime.dispose();
  });

  it('keeps a runtime resident when recorder flush blocks suspension', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-suspend-flush-failure-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/suspend-flush-failure' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'activate before flush failure' },
    });
    expect(prompted.success).toBe(true);
    const generationId = await waitForGeneration(runtime, sessionId);
    await waitForResidency(runtime, sessionId, 'resident-idle');
    const recorders = (
      runtime as unknown as {
        transcriptRecorders: Map<string, { flush: () => Promise<void> }>;
      }
    ).transcriptRecorders;
    const recorder = recorders.get(sessionId);
    if (!recorder) throw new Error('transcript recorder was not bound');
    const originalFlush = recorder.flush;
    recorder.flush = async () => {
      throw new Error('injected flush failure');
    };

    const residency = residencyOf(runtime);
    expect(await residency.requestSuspend(sessionId, generationId, 'manual')).toBe(false);
    expect(residency.getResidency(sessionId)).toBe('resident-idle');
    const resumed = await runtime.handleCommand({ type: 'session/resume', sessionId });
    expect(resumed).toMatchObject({ success: true, data: { live: true } });

    recorder.flush = originalFlush;
    await runtime.dispose();
  });

  it('rolls back a cold activation when Run generation attachment conflicts', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-generation-conflict-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/generation-conflict' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'activate before generation conflict' },
    });
    expect(prompted.success).toBe(true);
    const generationId = await waitForGeneration(runtime, sessionId);
    await waitForResidency(runtime, sessionId, 'resident-idle');
    const residency = residencyOf(runtime);
    // resident-idle precedes final Run cleanup; wait for the real suspension,
    // not just the first idle status sample under full-suite load.
    await vi.waitFor(async () => {
      expect(await residency.requestSuspend(sessionId, generationId, 'manual')).toBe(true);
    }, { timeout: 5_000, interval: 20 });

    const registry = (
      runtime as unknown as {
        runRegistry: import('./run-registry.js').RunRegistry;
      }
    ).runRegistry;
    const run = registry.createForegroundRun(sessionId);
    expect(registry.attachRuntimeGeneration(run.runId, 'generation-conflict')).toMatchObject({
      ok: true,
    });
    const activate = (
      runtime as unknown as {
        activateSessionRuntime: (
          sessionId: string,
          runId: string,
          signal: AbortSignal,
        ) => Promise<unknown>;
      }
    ).activateSessionRuntime.bind(runtime);

    await expect(
      activate(sessionId, run.runId, registry.getSignal(run.runId) ?? new AbortController().signal),
    ).rejects.toThrow('generation attach failed');
    expect(residency.getResidency(sessionId)).toBe('cold');
    const resumed = await runtime.handleCommand({ type: 'session/resume', sessionId });
    expect(resumed).toMatchObject({ success: true, data: { live: false } });
    registry.terminate(run.runId, 'failed', 'failed');
    await runtime.dispose();
  });

  it('never suspends a busy or protected runtime (ADR 0040 §5)', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-suspend-busy-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/suspend-busy' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'make me busy' },
    });
    // Deterministically wait for the run to finish (mock stream + recorder
    // persist latency varies under full-suite load).
    const runRegistry = (
      runtime as unknown as { runRegistry: import('./run-registry.js').RunRegistry }
    ).runRegistry;
    for (let attempt = 0; attempt < 100 && runRegistry.getForegroundRun(sessionId); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const residency = residencyOf(runtime);
    const generationId = generationOf(runtime, sessionId);
    // An active Run marks the runtime busy; the sweep must not evict it.
    residency.markBusy(sessionId, generationId);
    await residency.sweepNow();
    expect(residency.getResidency(sessionId)).toBe('resident-busy');
    expect(residency.beginSuspend(sessionId, generationId, 'idle-ttl')).toEqual({
      ok: false,
      reason: 'protected',
    });

    // An explicit protection lease (compaction) is equally non-evictable.
    residency.markIdle(sessionId, generationId);
    expect(residency.protect(sessionId, generationId)).toBe(true);
    await residency.sweepNow();
    expect(residency.getResidency(sessionId)).toBe('resident-idle');
    residency.releaseProtection(sessionId, generationId);

    // The Host blocker predicate also reports protected while a Run is live.
    const protectedPredicate = (
      runtime as unknown as {
        isSessionRuntimeProtected: (sessionId: string) => boolean;
      }
    ).isSessionRuntimeProtected;
    const run = (runtime as unknown as { runRegistry: import('./run-registry.js').RunRegistry })
      .runRegistry;
    run.createForegroundRun(sessionId, generationId);
    expect(protectedPredicate.call(runtime, sessionId)).toBe(true);
    await runtime.dispose();
  });

  it('reports aggregate runtime resources and eviction counters (ADR 0040 §8)', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-resources-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const initial = await runtime.handleCommand({ type: 'host/runtime-resources' });
    expect(initial.success).toBe(true);
    if (!initial.success) throw new Error(initial.error);
    const initialData = initial.data as HostRuntimeResourcesData;
    expect(initialData.counts.resident).toBe(0);
    expect(initialData.counts.idle).toBe(0);
    expect(initialData.counts.busy).toBe(0);
    expect(initialData.waiterCount).toBe(0);
    expect(initialData.execution.effectiveMaxConcurrentRuns).toBe(8);
    expect(initialData.execution.activeRuns).toBe(0);
    expect(initialData.budget.maxIdleRuntimes).toBe(2);
    expect(initialData.budget.memoryHighWaterMiB).toBeGreaterThanOrEqual(512);
    expect(initialData.memory.hostRssMiB).toBeGreaterThan(0);
    expect(initialData.counters.evictedByIdleTtl).toBe(0);
    expect(initialData.counters.memoryPressureFailures).toBe(0);

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/resources-project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello resources' },
    });
    // Poll until the run terminally marks the runtime idle (mock stream +
    // recorder persist latency varies under full-suite load).
    let afterData: HostRuntimeResourcesData | null = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await runtime.handleCommand({ type: 'host/runtime-resources' });
      expect(poll.success).toBe(true);
      if (!poll.success) throw new Error(poll.error);
      const candidate = poll.data as HostRuntimeResourcesData;
      if (candidate.counts.resident === 1 && candidate.counts.idle === 1) {
        afterData = candidate;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(afterData).not.toBeNull();
    if (afterData === null) throw new Error('timed out waiting for resident idle runtime');
    expect(afterData.counts.busy).toBe(0);

    // Manual suspension drives the eviction path; the counter reflects it.
    const residency = residencyOf(runtime);
    const generationId = generationOf(runtime, sessionId);
    expect(await residency.requestSuspend(sessionId, generationId, 'idle-ttl')).toBe(true);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const poll = await runtime.handleCommand({ type: 'host/runtime-resources' });
      if (poll.success && (poll.data as HostRuntimeResourcesData).counts.resident === 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const afterSuspend = await runtime.handleCommand({ type: 'host/runtime-resources' });
    expect(afterSuspend.success).toBe(true);
    if (!afterSuspend.success) throw new Error(afterSuspend.error);
    const suspendedData = afterSuspend.data as HostRuntimeResourcesData;
    expect(suspendedData.counts.resident).toBe(0);
    expect(suspendedData.counters.evictedByIdleTtl).toBe(1);

    // ADR 0040 WP7: cold projection must remain truthful after suspension so
    // Desktop/CLI can show Cold + last eviction reason (never "Unknown").
    const runtimeStatus = await runtime.handleCommand({
      type: 'session/runtime-status',
      sessionId,
    });
    expect(runtimeStatus).toMatchObject({
      success: true,
      data: {
        status: {
          sessionId,
          residency: 'cold',
          lastEvictionReason: 'idle-ttl',
        },
      },
    });
    await runtime.dispose();
  });

  it('creates sessions without waiting on residency capacity', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-create-admission-'));
    const { savePiwinConfig, createDefaultPiwinConfig } = await import('./config-store.js');
    const config = createDefaultPiwinConfig();
    config.session = {
      autoName: false,
      runtimeRetention: {
        idleTtlSeconds: 600,
        maxIdleRuntimes: 1,
        maxResidentRuntimes: 1,
      },
    };
    await savePiwinConfig(config, rootDir);
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const first = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/create-admission', sessionName: 'holder' },
    });
    expect(first.success).toBe(true);
    if (!first.success) throw new Error(first.error);
    const firstId = (first.data as { sessionId: string }).sessionId;

    const second = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/create-admission', sessionName: 'waiter' },
    });
    expect(second.success).toBe(true);
    if (!second.success) throw new Error(second.error);
    const secondId = (second.data as { sessionId: string }).sessionId;
    expect(secondId).not.toBe(firstId);
    expect(residencyOf(runtime).getCounts().resident).toBe(0);
    expect(residencyOf(runtime).getCounts().waiterCount).toBe(0);

    const firstPrompt = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId: firstId,
      input: { text: 'hold the only slot' },
    });
    expect(firstPrompt.success).toBe(true);
    await runtime.dispose();
  });

  it('protects sessions by pending permission and Extension UI value session ids', async () => {
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: await mkdtemp(join(tmpdir(), 'piwin-host-protect-')),
    });
    const internals = runtime as unknown as {
      isSessionRuntimeProtected: (sessionId: string) => boolean;
      pendingPermissions: Map<string, { sessionId: string }>;
      pendingExtensionUi: Map<string, { sessionId: string }>;
    };
    internals.pendingPermissions.set('permission-request-id', { sessionId: 'permission-session' });
    internals.pendingExtensionUi.set('ui-request-id', { sessionId: 'ui-session' });
    expect(internals.isSessionRuntimeProtected('permission-session')).toBe(true);
    expect(internals.isSessionRuntimeProtected('ui-session')).toBe(true);
    internals.pendingPermissions.clear();
    internals.pendingExtensionUi.clear();
    await runtime.dispose();
  });

  it('never publishes a prompt-activated runtime as idle before its run ends', async () => {
    // Regression: activation committed resident-idle, awaited disk, then marked
    // busy. A poller (or the idle sweep) that looked inside that await saw an
    // idle runtime with a running Run; under load the window was wide enough
    // to fail the suspension test below.
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-activation-residency-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const controller = (
      runtime as unknown as {
        runtimeController: import('./sessions/session-runtime-controller.js').SessionRuntimeController;
      }
    ).runtimeController;
    const published: string[] = [];
    const originalSetResidency = controller.setResidency.bind(controller);
    controller.setResidency = (...args: Parameters<typeof controller.setResidency>) => {
      published.push(args[1]);
      return originalSetResidency(...args);
    };
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/activation-residency' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'activate through a run' },
    });
    expect(prompted.success).toBe(true);
    await waitForGeneration(runtime, sessionId);
    await waitForResidency(runtime, sessionId, 'resident-idle');

    const firstIdle = published.indexOf('resident-idle');
    expect(published.slice(0, firstIdle)).toContain('resident-busy');
    await runtime.dispose();
  });

  it('finishes cold cleanup after an unsubscribe throws post-detach', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-suspend-unsubscribe-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/suspend-unsubscribe' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'activate before unsubscribe test' },
    });
    expect(prompted.success).toBe(true);
    await waitForGeneration(runtime, sessionId);
    await waitForResidency(runtime, sessionId, 'resident-idle');
    const unsubscribers = (runtime as unknown as { unsubscribers: Map<string, () => void> })
      .unsubscribers;
    const original = unsubscribers.get(sessionId);
    if (original === undefined) throw new Error('session unsubscribe was not bound');
    unsubscribers.set(sessionId, () => {
      original();
      throw new Error('injected unsubscribe failure');
    });

    const residency = residencyOf(runtime);
    expect(
      await residency.requestSuspend(sessionId, generationOf(runtime, sessionId), 'manual'),
    ).toBe(true);
    expect(residency.getResidency(sessionId)).toBe('cold');
    const resumed = await runtime.handleCommand({ type: 'session/resume', sessionId });
    expect(resumed).toMatchObject({ success: true, data: { live: false } });
    await runtime.dispose();
  });

  it('continues Host/backend disposal when a recorder flush rejects', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-dispose-flush-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/dispose-flush' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'activate recorder' },
    });
    expect(prompted.success).toBe(true);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const internalsProbe = runtime as unknown as {
        transcriptRecorders: Map<string, { flush: () => Promise<void> }>;
      };
      if (internalsProbe.transcriptRecorders.get(sessionId)) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const internals = runtime as unknown as {
      host: { dispose: () => Promise<void> };
      transcriptRecorders: Map<string, { flush: () => Promise<void> }>;
    };
    const recorder = internals.transcriptRecorders.get(sessionId);
    if (recorder === undefined) throw new Error('transcript recorder was not bound');
    recorder.flush = async () => {
      throw new Error('injected shutdown flush failure');
    };
    const originalHostDispose = internals.host.dispose.bind(internals.host);
    let hostDisposed = false;
    internals.host.dispose = async () => {
      hostDisposed = true;
      await originalHostDispose();
    };

    await expect(runtime.dispose()).rejects.toThrow('HostRuntime shutdown completed with errors');
    expect(hostDisposed).toBe(true);
    expect(residencyOf(runtime).getCounts().resident).toBe(0);
  });

  it('loads persisted runtime retention and advertises residency capabilities', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-retention-config-'));
    const { savePiwinConfig, createDefaultPiwinConfig } = await import('./config-store.js');
    const config = createDefaultPiwinConfig();
    config.session = {
      autoName: true,
      runtimeRetention: {
        idleTtlSeconds: 45,
        maxIdleRuntimes: 1,
        maxResidentRuntimes: 2,
        memoryHighWaterMiB: 768,
      },
    };
    await savePiwinConfig(config, rootDir);
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const resources = await runtime.handleCommand({ type: 'host/runtime-resources' });
    expect(resources).toMatchObject({
      success: true,
      data: {
        budget: {
          maxResidentRuntimes: 2,
          maxIdleRuntimes: 1,
          memoryHighWaterMiB: 768,
        },
      },
    });
    const status = await runtime.handleCommand({ type: 'host/status' });
    expect(status).toMatchObject({
      success: true,
      data: {
        // Nothing is running yet; Desktop updates without asking (ADR 0097).
        busySessionCount: 0,
        capabilities: {
          runtimeResidency: true,
          sessionOutlinePage: true,
        },
      },
    });
    await runtime.dispose();
  });

  it('preserves runtime-memory-pressure as the Run terminal code', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-memory-terminal-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const registry = (
      runtime as unknown as {
        runRegistry: import('./run-registry.js').RunRegistry;
      }
    ).runRegistry;
    const context = (
      runtime as unknown as {
        buildSessionLiveContext: () => import('./commands/session-live-commands.js').SessionLiveContext;
      }
    ).buildSessionLiveContext();
    const run = registry.createForegroundRun('session-memory-pressure');

    expect(
      await context.terminateRun(
        run.sessionId,
        run.runId,
        'failed',
        'runtime-memory-pressure',
        'aggregate RSS exceeded the high water mark',
      ),
    ).toBe(true);
    expect(registry.get(run.runId)).toMatchObject({
      status: 'failed',
      terminalCode: 'runtime-memory-pressure',
    });
    await runtime.dispose();
  });

  it('supports manual session compaction on mock sessions', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-compact-'));
    const events: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event') {
          events.push(message.event.type);
        }
      },
    });
    const created = await runtime.handleCommand({
      id: 'c1',
      type: 'session/create',
      input: { projectPath: '/tmp/compact-project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const compacted = await runtime.handleCommand({
      id: 'c2',
      type: 'session/compact',
      sessionId,
      customInstructions: 'keep recent tools',
    });
    expect(compacted.success).toBe(true);
    if (!compacted.success) throw new Error(compacted.error);
    const data = compacted.data as { ok: boolean; message?: string };
    expect(data.ok).toBe(true);
    expect(events.filter((type) => type === 'compaction/start')).toHaveLength(1);
    expect(events.filter((type) => type === 'compaction/end')).toHaveLength(1);

    const settings = await runtime.handleCommand({
      id: 'c3',
      type: 'session/compaction-settings',
      sessionId,
    });
    expect(settings.success).toBe(true);
    if (!settings.success) throw new Error(settings.error);
    expect((settings.data as { supported: boolean }).supported).toBe(true);

    await runtime.dispose();
  });

  it('persists and approves a session plan artifact', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-'));
    const pushes: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message.type),
    });
    await runtime.handleCommand({
      id: 'p0',
      type: 'project/open',
      path: '/tmp/plan-project',
    });
    const created = await runtime.handleCommand({
      id: 'p1',
      type: 'session/create',
      input: { projectPath: '/tmp/plan-project', sessionName: 'plan-demo' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    const plan = {
      id: 'plan-1',
      sessionId,
      projectPath: '/tmp/plan-project',
      status: 'draft' as const,
      title: 'Demo',
      goal: 'Prove plan IPC',
      steps: [{ id: '1', title: 'Write plan', status: 'pending' as const }],
      revision: 0,
      createdAt: now,
      updatedAt: now,
      source: 'user' as const,
    };
    const setResult = await runtime.handleCommand({
      id: 'p2',
      type: 'plan/set',
      sessionId,
      expected: null,
      plan,
    });
    expect(setResult.success).toBe(true);
    if (!setResult.success) throw new Error(setResult.error);
    const approved = await runtime.handleCommand({
      id: 'p3',
      type: 'plan/approve',
      sessionId,
    });
    expect(approved.success).toBe(true);
    if (!approved.success) throw new Error(approved.error);
    expect((approved.data as { plan: { status: string } }).plan.status).toBe('approved');
    expect(pushes).toContain('plan/updated');
    await runtime.dispose();
  });

  it('rejects plan/execute when no plan exists', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-exec-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: '/tmp/plan-exec' });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-exec' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const result = await runtime.handleCommand({
      type: 'plan/execute',
      request: { sessionId, planId: 'missing', mode: 'inline' },
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain('No plan');
    }
    await runtime.dispose();
  });

  it('rejects plan/execute when plan is not approved', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-draft-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: '/tmp/plan-draft' });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-draft' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p1',
        sessionId,
        projectPath: '/tmp/plan-draft',
        status: 'draft',
        title: 'T',
        goal: 'G',
        steps: [{ id: '1', title: 'A', status: 'pending' }],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'user',
      },
    });
    const result = await runtime.handleCommand({
      type: 'plan/execute',
      request: { sessionId, planId: 'p1', mode: 'inline' },
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain('approved');
    }
    await runtime.dispose();
  });

  it('atomically approves and starts a draft plan with revision protection', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-atomic-exec-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-atomic-exec' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p-atomic',
        sessionId,
        projectPath: '/tmp/plan-atomic-exec',
        status: 'draft',
        title: 'Atomic plan',
        goal: 'Start without an approval race',
        steps: [{ id: '1', title: 'Execute', status: 'pending' }],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'skill',
        skillId: 'writing-plans',
      },
    });

    const stale = await runtime.handleCommand({
      type: 'plan/execute',
      request: {
        sessionId,
        planId: 'p-atomic',
        mode: 'inline',
        expectedRevision: 99,
        approveDraft: true,
      },
    });
    expect(stale.success).toBe(false);
    if (!stale.success) expect(stale.error).toContain('revision mismatch');

    const started = await runtime.handleCommand({
      type: 'plan/execute',
      request: {
        sessionId,
        planId: 'p-atomic',
        mode: 'inline',
        expectedRevision: 0,
        approveDraft: true,
      },
    });
    expect(started.success).toBe(true);
    await runtime.dispose();
  });

  it('fails a writing-plans Run that does not persist a new skill plan revision', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-writing-plan-invariant-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message),
    });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/writing-plan-invariant' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const response = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: {
        text: '[piwin-skill:writing-plans]\nCreate the plan.',
        skillId: 'writing-plans',
      },
    });
    expect(response.success).toBe(true);
    if (!response.success) throw new Error(response.error);
    const runId = (response.data as { runId: string }).runId;
    await vi.waitFor(
      () => {
        expect(
          pushes.some(
            (push) =>
              push.type === 'run/terminal' &&
              push.run.runId === runId &&
              push.run.status === 'failed',
          ),
        ).toBe(true);
      },
      { timeout: 5_000 },
    );
    expect(
      pushes.some(
        (push) =>
          push.type === 'event' &&
          push.event.type === 'error' &&
          push.event.message.includes('plan-not-persisted'),
      ),
    ).toBe(true);
    await runtime.dispose();
  });

  it('starts inline execution after approval and pushes execution-updated', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-inline-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message),
    });
    await runtime.handleCommand({ type: 'project/open', path: '/tmp/plan-inline' });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-inline' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p1',
        sessionId,
        projectPath: '/tmp/plan-inline',
        status: 'draft',
        title: 'T',
        goal: 'G',
        steps: [{ id: '1', title: 'A', status: 'pending' }],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'user',
      },
    });
    await runtime.handleCommand({ type: 'plan/approve', sessionId });
    const result = await runtime.handleCommand({
      type: 'plan/execute',
      request: { sessionId, planId: 'p1', mode: 'inline' },
    });
    expect(result.success).toBe(true);
    if (!result.success) throw new Error(result.error);
    const planRunId = (result.data as { runId: string }).runId;
    const deadline = Date.now() + 1_000;
    while (
      Date.now() < deadline &&
      !pushes.some((push) => push.type === 'run/terminal' && push.run.runId === planRunId)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(pushes.some((push) => push.type === 'plan/execution-updated')).toBe(true);
    const foreground = pushes.find(
      (push) =>
        push.type === 'run/updated' &&
        push.run.kind === 'session-turn' &&
        push.run.parentRunId === planRunId,
    );
    expect(foreground).toBeDefined();
    expect(
      pushes.some(
        (push) =>
          push.type === 'run/terminal' &&
          push.run.runId === planRunId &&
          push.run.status === 'failed',
      ),
    ).toBe(true);
    const latest = await runtime.handleCommand({ type: 'plan/get', sessionId });
    expect(latest.success).toBe(true);
    if (!latest.success) throw new Error(latest.error);
    const latestPlan = (
      latest.data as { plan: { status: string; execution?: { status?: string } } }
    ).plan;
    expect(latestPlan.status).toBe('approved');
    expect(latestPlan.execution?.status).toBe('failed');
    await runtime.dispose();
  });

  it('rejects plan/execute while a session body job holds the lock', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-busy-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: '/tmp/plan-busy' });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-busy' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p-busy',
        sessionId,
        projectPath: '/tmp/plan-busy',
        status: 'draft',
        title: 'T',
        goal: 'G',
        steps: [{ id: '1', title: 'A', status: 'pending' }],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'user',
      },
    });
    await runtime.handleCommand({ type: 'plan/approve', sessionId });
    const reserved = (
      runtime as unknown as { sessionBodyGate: { tryReserve: (id: string) => boolean } }
    ).sessionBodyGate.tryReserve(sessionId);
    expect(reserved).toBe(true);
    const result = await runtime.handleCommand({
      type: 'plan/execute',
      request: { sessionId, planId: 'p-busy', mode: 'subagent-driven' },
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain('session-busy');
      expect(result.problem?.code).toBe('session-busy');
    }
    const latest = await runtime.handleCommand({ type: 'plan/get', sessionId });
    expect(latest.success).toBe(true);
    if (!latest.success) throw new Error(latest.error);
    expect((latest.data as { plan: { status: string } }).plan.status).toBe('approved');
    await runtime.dispose();
  });

  it('inherits the active composer model for an unpinned subagent task', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-subagent-model-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const composerModel = {
      protocol: 'openai-compatible' as const,
      providerId: 'composer-provider',
      modelId: 'composer-model',
    };
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/subagent-model', model: composerModel },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prepared = await (
      runtime as unknown as {
        prepareSubagentBatch: (request: {
          parentSessionId: string;
          tasks: Array<{
            id: string;
            parentSessionId: string;
            task: string;
            profileId: string;
          }>;
        }) => Promise<{
          tasks: Array<{ model?: typeof composerModel }>;
        }>;
      }
    ).prepareSubagentBatch({
      parentSessionId: sessionId,
      tasks: [
        {
          id: 'scout-1',
          parentSessionId: sessionId,
          task: 'Inspect the relevant files.',
          profileId: 'explorer',
        },
      ],
    });

    expect(prepared.tasks[0]?.model).toEqual(composerModel);
    await runtime.dispose();
  });

  it('routes only freehand read-only model-facing tasks to the configured model', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-freehand-routing-'));
    const { savePiwinConfig, createDefaultPiwinConfig } = await import('./config-store.js');
    const config = createDefaultPiwinConfig();
    config.providers = [
      {
        id: 'test-provider',
        protocol: 'openai-compatible',
        name: 'Test',
        baseUrl: 'https://example.test/v1',
        models: [{ id: 'light' }, { id: 'pinned' }, { id: 'explicit' }],
      },
    ];
    const light = {
      providerId: 'test-provider',
      modelId: 'light',
      protocol: 'openai-compatible' as const,
    };
    const pinned = {
      providerId: 'test-provider',
      modelId: 'pinned',
      protocol: 'openai-compatible' as const,
    };
    const explicit = {
      providerId: 'test-provider',
      modelId: 'explicit',
      protocol: 'openai-compatible' as const,
    };
    config.subagents = {
      profiles: [
        { id: 'pinned-reader', description: 'read', isolation: 'readonly', model: pinned },
        { id: 'writer', description: 'write', isolation: 'worktree' },
      ],
      maxConcurrency: 4,
      maxTasksPerRun: 8,
      processIsolation: 'required',
      parallelWritePolicy: 'worktree-only',
      dirtyBasePolicy: 'ask',
      freehandReadonlyModel: light,
    };
    await savePiwinConfig(config, rootDir);
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const main = { providerId: 'main', modelId: 'primary', protocol: 'openai-compatible' as const };
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/freehand-routing', model: main },
    });
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const prepare = (
      task: {
        role?: string;
        profileId?: string;
        model?: typeof light;
        isolationOverride?: 'readonly' | 'worktree';
      },
      source: 'model-tool-freehand' | 'model-tool' | 'plan' = 'model-tool-freehand',
    ) =>
      runtime.prepareSubagentBatch(
        {
          parentSessionId: sessionId,
          tasks: [{ id: 'task', parentSessionId: sessionId, task: 'Inspect code', ...task }],
        },
        source,
      );
    try {
      expect((await prepare({})).tasks[0]?.model).toMatchObject(light);
      expect((await prepare({ role: 'scout' })).tasks[0]?.model).toMatchObject(light);
      expect(
        (await prepare({ role: 'reviewer', isolationOverride: 'readonly' })).tasks[0]?.model,
      ).toMatchObject(light);
      expect((await prepare({ role: 'coder' })).tasks[0]?.model).toEqual(main);
      expect((await prepare({ role: 'implementer' })).tasks[0]?.model).toEqual(main);
      expect((await prepare({ isolationOverride: 'worktree' })).tasks[0]?.model).toEqual(main);
      expect(
        (await prepare({ profileId: 'writer', isolationOverride: 'readonly' })).tasks[0]?.model,
      ).toEqual(main);
      expect((await prepare({ profileId: 'pinned-reader' })).tasks[0]?.model).toEqual(pinned);
      expect((await prepare({ model: explicit })).tasks[0]?.model).toEqual(explicit);
      expect((await prepare({}, 'plan')).tasks[0]?.model).toEqual(main);
      expect((await prepare({}, 'model-tool')).tasks[0]?.model).toEqual(main);
      config.subagents.freehandReadonlyModel = { providerId: 'missing', modelId: 'gone' };
      await savePiwinConfig(config, rootDir);
      await expect(prepare({ role: 'scout' })).rejects.toMatchObject({
        code: 'subagent-model-unavailable',
        retryable: false,
        message: expect.stringMatching(/freehand read-only subagent model.*unavailable/),
      });
      const { createSubagentStartTool } = await import('./subagent-start-tool.js');
      const { createSubagentRunTool } = await import('./subagent-run-tool.js');
      // Mock foreground tests don't compose real child orchestration by default.
      // Admission is tested with it installed, but must never start its worker.
      runtime.composeSubagentOrchestrator();
      const seam = runtime.getSubagentSeam(sessionId);
      if (!seam) throw new Error('expected Host subagent control seam');
      const start = createSubagentStartTool({ sessionId, seam });
      const sync = createSubagentRunTool({ sessionId, seam });
      const execute = (tool: typeof start) => tool.execute(
        { task: 'Read the synthetic fixture', role: 'scout' },
        new AbortController().signal,
        {
          toolName: tool.descriptor.name,
          sessionId,
          runtimeGenerationId: 'test-generation',
          runId: 'test-parent-run',
        },
      );
      const results = [...await Promise.all([execute(start), execute(start), execute(start)]), await execute(start)];
      results.push(await execute(sync));
      for (const result of results) {
        expect(result).toMatchObject({
          ok: false, code: 'subagent-model-unavailable', retryable: false,
        });
      }
      const afterFailedStarts = await runtime.handleCommand({
        type: 'session/list-children', parentSessionId: sessionId,
      });
      expect(afterFailedStarts).toMatchObject({
        success: true,
        data: { sessions: [], invocations: [] },
      });
      expect((await prepare({ isolationOverride: 'worktree' })).tasks[0]?.model).toEqual(main);
      config.subagents.freehandReadonlyModel = light;
      await savePiwinConfig(config, rootDir);
      expect((await prepare({ role: 'scout' })).tasks[0]?.model).toMatchObject(light);
    } finally {
      await runtime.dispose();
    }
  });

  it('persists plan abort before cancelling and terminalizes the Plan Run', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-abort-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => pushes.push(message),
    });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-abort' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p-abort',
        sessionId,
        projectPath: '/tmp/plan-abort',
        status: 'draft',
        title: 'Abort me',
        goal: 'Exercise cancellation',
        steps: [{ id: '1', title: 'Wait', status: 'pending' }],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'user',
      },
    });
    await runtime.handleCommand({ type: 'plan/approve', sessionId });
    const execution = await runtime.handleCommand({
      type: 'plan/execute',
      request: { sessionId, planId: 'p-abort', mode: 'inline' },
    });
    expect(execution.success).toBe(true);
    if (!execution.success) throw new Error(execution.error);
    const planRunId = (execution.data as { runId: string }).runId;

    const aborted = await runtime.handleCommand({
      type: 'plan/abort',
      sessionId,
      planId: 'p-abort',
    });
    expect(aborted.success).toBe(true);
    const deadline = Date.now() + 1_000;
    while (
      Date.now() < deadline &&
      !pushes.some((push) => push.type === 'run/terminal' && push.run.runId === planRunId)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(
      pushes.some(
        (push) =>
          push.type === 'plan/updated' &&
          push.plan?.status === 'abandoned' &&
          push.plan.execution?.status === 'aborted',
      ),
    ).toBe(true);
    expect(
      pushes.some(
        (push) =>
          push.type === 'run/terminal' &&
          push.run.runId === planRunId &&
          push.run.status === 'cancelled',
      ),
    ).toBe(true);
    await runtime.dispose();
  });

  it('inherits global auto-compact default and session override source', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-auto-compact-'));
    const { savePiwinConfig, createDefaultPiwinConfig } = await import('./config-store.js');
    const config = createDefaultPiwinConfig();
    config.compaction = { autoEnabledDefault: false };
    await savePiwinConfig(config, rootDir);

    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/auto-c' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const settings = await runtime.handleCommand({
      type: 'session/compaction-settings',
      sessionId,
    });
    expect(settings.success).toBe(true);
    if (!settings.success) throw new Error(settings.error);
    const data = settings.data as {
      source?: string;
      globalDefault?: boolean;
      autoCompactionEnabled: boolean;
    };
    expect(data.globalDefault).toBe(false);
    expect(data.source).toBe('global');
    expect(data.autoCompactionEnabled).toBe(false);

    const overridden = await runtime.handleCommand({
      type: 'session/set-auto-compaction',
      sessionId,
      enabled: true,
    });
    expect(overridden.success).toBe(true);
    const after = await runtime.handleCommand({
      type: 'session/compaction-settings',
      sessionId,
    });
    expect(after.success).toBe(true);
    if (!after.success) throw new Error(after.error);
    expect((after.data as { source?: string }).source).toBe('session');
    expect((after.data as { autoCompactionEnabled: boolean }).autoCompactionEnabled).toBe(true);

    await runtime.dispose();
  });

  it('updates plan steps via plan/update-step and auto-completes', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-plan-step-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: '/tmp/plan-step' });
    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/plan-step' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;
    const now = new Date().toISOString();
    await runtime.handleCommand({
      type: 'plan/set',
      sessionId,
      expected: null,
      plan: {
        id: 'p1',
        sessionId,
        projectPath: '/tmp/plan-step',
        status: 'draft',
        title: 'T',
        goal: 'G',
        steps: [
          { id: '1', title: 'A', status: 'pending' },
          { id: '2', title: 'B', status: 'pending' },
        ],
        revision: 0,
        createdAt: now,
        updatedAt: now,
        source: 'user',
      },
    });
    await runtime.handleCommand({ type: 'plan/approve', sessionId });

    const step1 = await runtime.handleCommand({
      type: 'plan/update-step',
      sessionId,
      stepId: '1',
      status: 'done',
    });
    expect(step1.success).toBe(true);
    if (!step1.success) throw new Error(step1.error);
    expect((step1.data as { plan: { status: string } }).plan.status).toBe('executing');

    const step2 = await runtime.handleCommand({
      type: 'plan/update-step',
      sessionId,
      stepId: '2',
      status: 'done',
    });
    expect(step2.success).toBe(true);
    if (!step2.success) throw new Error(step2.error);
    expect((step2.data as { plan: { status: string } }).plan.status).toBe('done');

    await runtime.dispose();
  });

  it('extension UI bridge request resolves via extension/ui_resolve', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-extui-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
    });

    const pending = runtime.requestExtensionUi({
      sessionId: 'sess-ext',
      requestId: 'ext-req-1',
      kind: 'confirm',
      title: 'Allow path-guard override?',
      message: 'Write to .env',
    });

    const resolved = await runtime.handleCommand({
      id: 'r1',
      type: 'extension/ui_resolve',
      requestId: 'ext-req-1',
      confirmed: true,
    });
    expect(resolved.success).toBe(true);

    await expect(pending).resolves.toEqual({ kind: 'confirm', confirmed: true });
    await runtime.dispose();
  });

  it('stop resolves a pending extension UI request and emits a terminal event', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-extui-stop-'));
    const pushes: HostPush[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      testFixture: 'hang-until-abort',
      onPush: (message) => pushes.push(message),
    });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/extui-stop-project' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'start a cancellable run' },
    });
    expect(prompted.success).toBe(true);
    if (!prompted.success) throw new Error(prompted.error);
    const runId = (prompted.data as { runId: string }).runId;

    const pendingUi = runtime.requestExtensionUi({
      sessionId,
      requestId: 'ext-stop-1',
      kind: 'select',
      title: 'Choose an option',
      options: ['one', 'two'],
    });

    const aborted = await runtime.handleCommand({
      type: 'session/abort',
      sessionId,
      runId,
    });
    expect(aborted).toMatchObject({
      success: true,
      data: { cancelled: true, runId },
    });
    await expect(pendingUi).resolves.toEqual({ kind: 'select', cancelled: true });

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const terminal = pushes.find(
        (push) =>
          push.type === 'run/terminal' &&
          push.run.sessionId === sessionId &&
          push.run.runId === runId,
      );
      if (terminal) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(
      pushes.some(
        (push) =>
          push.type === 'run/terminal' &&
          push.run.sessionId === sessionId &&
          push.run.runId === runId &&
          push.run.status === 'cancelled',
      ),
    ).toBe(true);

    await runtime.dispose();
  });

  it('cron/run respects automation.enabled and cronEnabled gates', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-cron-gate-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const job = {
      id: 'cron-test-1',
      name: 'gate-test',
      enabled: true,
      schedule: 'every:1m',
      type: 'prompt' as const,
      promptText: 'hello',
      projectPath: '/tmp/project',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const upserted = await runtime.handleCommand({ type: 'cron/upsert', job });
    expect(upserted.success).toBe(true);

    const blockedMaster = await runtime.handleCommand({ type: 'cron/run', jobId: job.id });
    expect(blockedMaster.success).toBe(true);
    if (!blockedMaster.success) throw new Error(blockedMaster.error);
    expect((blockedMaster.data as { ok: boolean; message?: string }).ok).toBe(false);
    expect((blockedMaster.data as { message?: string }).message).toMatch(/automation disabled/i);

    const cfgRes = await runtime.handleCommand({ type: 'settings/get' });
    expect(cfgRes.success).toBe(true);
    if (!cfgRes.success) throw new Error(cfgRes.error);
    const snapshot = (
      cfgRes.data as {
        snapshot: { config: import('@piwin/contracts').PiwinConfig; revision: string };
      }
    ).snapshot;
    const config = snapshot.config;
    const enabledOnly = await runtime.handleCommand({
      type: 'settings/apply',
      input: {
        expectedRevision: snapshot.revision,
        mutations: buildSettingsDomainMutations(config, {
          ...config,
          automation: { enabled: true, cronEnabled: false, hooksEnabled: false },
        }),
      },
    });
    expect(enabledOnly.success).toBe(true);

    const blockedCron = await runtime.handleCommand({ type: 'cron/run', jobId: job.id });
    expect(blockedCron.success).toBe(true);
    if (!blockedCron.success) throw new Error(blockedCron.error);
    expect((blockedCron.data as { ok: boolean; message?: string }).ok).toBe(false);
    expect((blockedCron.data as { message?: string }).message).toMatch(/cron disabled/i);

    await runtime.dispose();
  });

  it('session rename/archive/delete follows archive-first policy', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-sess-lifecycle-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/lifecycle-project', sessionName: 'Original' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const renamed = await runtime.handleCommand({
      type: 'session/rename',
      sessionId,
      name: '  Renamed Agent  ',
    });
    expect(renamed.success).toBe(true);
    expect((renamed as { data: { name: string } }).data.name).toBe('Renamed Agent');

    const activeList = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/lifecycle-project',
    });
    expect(activeList.success).toBe(true);
    expect(
      (activeList as { data: { sessions: { id: string; name?: string }[] } }).data.sessions.map(
        (item) => item.name,
      ),
    ).toContain('Renamed Agent');

    const deleteTooSoon = await runtime.handleCommand({
      type: 'session/delete',
      sessionId,
    });
    expect(deleteTooSoon.success).toBe(false);

    const archived = await runtime.handleCommand({ type: 'session/archive', sessionId });
    expect(archived.success).toBe(true);

    const afterArchive = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/lifecycle-project',
    });
    expect(
      (afterArchive as { data: { sessions: { id: string }[] } }).data.sessions.map(
        (item) => item.id,
      ),
    ).not.toContain(sessionId);

    const withArchived = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/lifecycle-project',
      includeArchived: true,
    });
    expect(
      (
        withArchived as { data: { sessions: { id: string; isArchived?: boolean }[] } }
      ).data.sessions.some((item) => item.id === sessionId && item.isArchived === true),
    ).toBe(true);

    // Seed session media vault — permanent delete must remove it with the session.
    const mediaSessionDir = join(rootDir, 'media', sessionId);
    await mkdir(mediaSessionDir, { recursive: true });
    await writeFile(join(mediaSessionDir, 'seed.png'), Buffer.from('png'));
    expect((await stat(join(mediaSessionDir, 'seed.png'))).isFile()).toBe(true);

    const deleted = await runtime.handleCommand({ type: 'session/delete', sessionId });
    expect(deleted.success).toBe(true);

    await expect(stat(mediaSessionDir)).rejects.toMatchObject({ code: 'ENOENT' });

    const finalList = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/lifecycle-project',
      includeArchived: true,
    });
    expect(
      (finalList as { data: { sessions: { id: string }[] } }).data.sessions.map((item) => item.id),
    ).not.toContain(sessionId);

    await runtime.dispose();
  });

  it('session/duplicate copies product transcript into a new session', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-dup-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { projectPath: '/tmp/dup-project', sessionName: 'Source Chat' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sourceId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId: sourceId,
      input: { text: 'remember this for the fork' },
    });
    expect(prompted.success).toBe(true);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const messages = await runtime.handleCommand({
        type: 'session/messages',
        sessionId: sourceId,
      });
      if (
        messages.success &&
        (messages.data as { messages: Array<{ role: string }> }).messages.some(
          (message) => message.role === 'user',
        )
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const duplicated = await runtime.handleCommand({
      type: 'session/duplicate',
      sessionId: sourceId,
    });
    expect(duplicated.success).toBe(true);
    if (!duplicated.success) throw new Error(duplicated.error);
    const data = duplicated.data as {
      sessionId: string;
      sourceSessionId: string;
      session: { name?: string; messageCount: number };
      messages: Array<{ text: string; role: string }>;
    };
    expect(data.sourceSessionId).toBe(sourceId);
    expect(data.sessionId).not.toBe(sourceId);
    expect(data.session.name).toBe('Copy of Source Chat');
    expect(data.messages.some((message) => message.role === 'user')).toBe(true);

    const listed = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/dup-project',
    });
    expect(listed.success).toBe(true);
    if (!listed.success) throw new Error(listed.error);
    const sessions = (listed.data as { sessions: Array<{ id: string }> }).sessions;
    expect(sessions.map((item) => item.id).sort()).toEqual([sourceId, data.sessionId].sort());

    await runtime.dispose();
  });

  it('continues a General session in a project without reclassifying the source', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-continue-project-'));
    const projectPath = join(rootDir, 'project');
    await mkdir(projectPath, { recursive: true });
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: projectPath });
    await runtime.handleCommand({ type: 'project/trust', path: projectPath });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { scope: { kind: 'general' }, sessionName: 'Mis-scoped history' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sourceId = (created.data as { sessionId: string }).sessionId;

    const continued = await runtime.handleCommand({
      type: 'session/duplicate',
      sessionId: sourceId,
      targetScope: { kind: 'project', projectPath },
      messageProjection: 'none',
    });
    expect(continued.success).toBe(true);
    if (!continued.success) throw new Error(continued.error);
    const data = continued.data as {
      sessionId: string;
      session: {
        name?: string;
        scope: { kind: string; projectPath?: string };
        workingDirectory: string;
      };
    };
    expect(data.session.name).toBe('Mis-scoped history');
    expect(data.session.scope).toEqual({ kind: 'project', projectPath });
    expect(data.session.workingDirectory).toBe(projectPath);

    const generalList = await runtime.handleCommand({
      type: 'session/list',
      scope: { kind: 'general' },
    });
    const projectList = await runtime.handleCommand({
      type: 'session/list',
      scope: { kind: 'project', projectPath },
    });
    expect(generalList.success).toBe(true);
    expect(projectList.success).toBe(true);
    if (!generalList.success || !projectList.success) throw new Error('session list failed');
    expect(
      (generalList.data as { sessions: Array<{ id: string }> }).sessions.map((item) => item.id),
    ).toContain(sourceId);
    expect(
      (projectList.data as { sessions: Array<{ id: string }> }).sessions.map((item) => item.id),
    ).toContain(data.sessionId);

    await runtime.dispose();
  });

  it('continues a project session in No Repo without reclassifying the source', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-continue-general-'));
    const projectPath = join(rootDir, 'project');
    await mkdir(projectPath, { recursive: true });
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    await runtime.handleCommand({ type: 'project/open', path: projectPath });
    await runtime.handleCommand({ type: 'project/trust', path: projectPath });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { scope: { kind: 'project', projectPath }, sessionName: 'Repo-bound history' },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sourceId = (created.data as { sessionId: string }).sessionId;

    const continued = await runtime.handleCommand({
      type: 'session/duplicate',
      sessionId: sourceId,
      targetScope: { kind: 'general' },
      messageProjection: 'none',
    });
    expect(continued.success).toBe(true);
    if (!continued.success) throw new Error(continued.error);
    const data = continued.data as {
      sessionId: string;
      session: {
        name?: string;
        scope: { kind: string; projectPath?: string };
        workingDirectory: string;
      };
    };
    expect(data.session.name).toBe('Repo-bound history');
    expect(data.session.scope).toEqual({ kind: 'general' });
    expect(data.session.workingDirectory).toBe(getPiwinGeneralWorkspacePath(rootDir));

    const generalList = await runtime.handleCommand({
      type: 'session/list',
      scope: { kind: 'general' },
    });
    const projectList = await runtime.handleCommand({
      type: 'session/list',
      scope: { kind: 'project', projectPath },
    });
    expect(generalList.success).toBe(true);
    expect(projectList.success).toBe(true);
    if (!generalList.success || !projectList.success) throw new Error('session list failed');
    expect(
      (generalList.data as { sessions: Array<{ id: string }> }).sessions.map((item) => item.id),
    ).toContain(data.sessionId);
    expect(
      (projectList.data as { sessions: Array<{ id: string }> }).sessions.map((item) => item.id),
    ).toContain(sourceId);

    await runtime.dispose();
  });

  it('lists and revokes project remembered permissions', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-perms-'));
    const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
    const projectPath = join(rootDir, 'workspace');
    await runtime.handleCommand({ type: 'project/open', path: projectPath });
    await runtime.handleCommand({ type: 'project/trust', path: projectPath });

    const projectsPath = getPiwinProjectsPath(rootDir);
    await allowNetworkWebSearch(projectsPath, projectPath);
    await allowNetworkFetchHost(projectsPath, projectPath, 'example.com');

    const listed = await runtime.handleCommand({
      type: 'project/permissions-list',
      path: projectPath,
    });
    expect(listed.success).toBe(true);
    if (!listed.success) throw new Error(listed.error);
    const keys = (listed.data as { permissions: Array<{ key: string }> }).permissions.map(
      (item) => item.key,
    );
    expect(keys.sort()).toEqual(['network:fetch:example.com', 'network:web_search']);

    const revoked = await runtime.handleCommand({
      type: 'project/permissions-revoke',
      path: projectPath,
      key: 'network:web_search',
    });
    expect(revoked.success).toBe(true);
    if (!revoked.success) throw new Error(revoked.error);
    const afterKeys = (revoked.data as { permissions: Array<{ key: string }> }).permissions.map(
      (item) => item.key,
    );
    expect(afterKeys).not.toContain('network:web_search');

    await runtime.dispose();
  });

  it('remembers bash allow rules with exact command match on project-scoped allow', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-bash-remember-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'permission/request') {
          void runtime.handleCommand({
            id: 'resolve',
            type: 'permission/resolve',
            requestId: message.requestId,
            decision: 'allow',
            rememberScope: 'project',
          });
        }
      },
    });
    const projectPath = join(rootDir, 'bash-project');
    await runtime.handleCommand({ type: 'project/open', path: projectPath });

    // Detail format from the parent-owned bash registration is `<reason>: <command>`. The command
    // after `: ` is what gets remembered, verbatim.
    const decision = await runtime.requestPermission({
      sessionId: 'sess-bash',
      projectPath,
      action: 'bash',
      detail: 'rm-recursive: rm -rf /tmp/foo',
      defaultDecision: 'ask',
    });
    expect(decision).toBe('allow');

    const projectsPath = getPiwinProjectsPath(rootDir);
    const allowlist = await getBashAllowlist(projectsPath, projectPath);
    expect(allowlist).toContain('rm -rf /tmp/foo');
    // Exact match only: a prefix-ish command must not be present.
    expect(allowlist).not.toContain('rm -rf /tmp/foo /etc');
    await runtime.dispose();
  });

  it('remembers file-write allow rules with the resolved absolute path', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-file-remember-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'permission/request') {
          void runtime.handleCommand({
            id: 'resolve',
            type: 'permission/resolve',
            requestId: message.requestId,
            decision: 'allow',
            rememberScope: 'project',
          });
        }
      },
    });
    const projectPath = join(rootDir, 'file-project');
    await runtime.handleCommand({ type: 'project/open', path: projectPath });

    const absPath = join(rootDir, 'outside.txt');
    const decision = await runtime.requestPermission({
      sessionId: 'sess-file',
      projectPath,
      action: 'file-write',
      detail: absPath,
      defaultDecision: 'ask',
    });
    expect(decision).toBe('allow');

    const projectsPath = getPiwinProjectsPath(rootDir);
    const allowlist = await getFileWriteAllowlist(projectsPath, projectPath);
    expect(allowlist).toContain(absPath);
    await runtime.dispose();
  });

  it('does not remember bash allow rules when no project path is present', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-bash-noproject-'));
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'permission/request') {
          void runtime.handleCommand({
            id: 'resolve',
            type: 'permission/resolve',
            requestId: message.requestId,
            decision: 'allow',
            rememberScope: 'project',
          });
        }
      },
    });
    // No projectPath supplied → general scope, nothing to remember.
    const decision = await runtime.requestPermission({
      sessionId: 'sess-general',
      action: 'bash',
      detail: 'rm-recursive: rm -rf /tmp/foo',
      defaultDecision: 'ask',
    });
    expect(decision).toBe('allow');
    await runtime.dispose();
  });

  it('persists native context copies host-side and never pushes them to clients', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-native-context-'));
    const pushedEventTypes: string[] = [];
    let messageEndCount = 0;
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event') {
          pushedEventTypes.push(message.event.type);
          if (message.event.type === 'message/end') {
            messageEndCount += 1;
          }
        }
      },
    });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { scope: { kind: 'general' } },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'native copy check' },
    });
    expect(prompted.success).toBe(true);
    // Mock emits message/end for the user echo and the assistant reply.
    for (let attempt = 0; attempt < 250; attempt += 1) {
      if (messageEndCount >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(messageEndCount).toBeGreaterThanOrEqual(2);
    // Native persistence is fire-and-forget behind the push; let it settle.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await runtime.dispose();

    expect(pushedEventTypes).not.toContain('message/native_context');

    const store = await openSessionTranscriptStore({
      dbPath: getPiwinSessionTranscriptDatabasePath(rootDir, sessionId),
      sessionId,
      projectPath: '',
    });
    const assistantRow = await store.lastMessageByRole('assistant');
    expect(assistantRow).toBeDefined();
    if (!assistantRow) throw new Error('missing assistant row');
    const entries = await store.readNativeEntries(assistantRow.id);
    expect(entries.length).toBeGreaterThan(0);
    const firstEntry = entries[0];
    if (!firstEntry) throw new Error('missing native entry');
    expect(JSON.parse(firstEntry.payload)).toMatchObject({ role: 'assistant' });
    store.close();
  });

  it('creates general sessions without project open/trust and isolates lists', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-host-general-'));
    const textDeltas: string[] = [];
    const runtime = new HostRuntime({
      mode: 'sdk',
      mock: true,
      piwinRoot: rootDir,
      onPush: (message) => {
        if (message.type === 'event' && message.event.type === 'message/text_delta') {
          textDeltas.push(message.event.delta);
        }
      },
    });

    const created = await runtime.handleCommand({
      type: 'session/create',
      input: { scope: { kind: 'general' } },
    });
    expect(created.success).toBe(true);
    if (!created.success) throw new Error(created.error);
    const sessionId = (created.data as { sessionId: string }).sessionId;

    const runtimeStatus = await runtime.handleCommand({
      type: 'session/runtime-status',
      sessionId,
    });
    expect(runtimeStatus.success).toBe(true);
    if (!runtimeStatus.success) throw new Error(runtimeStatus.error);
    expect(
      (runtimeStatus.data as { status: { state: string; generationId?: string } }).status,
    ).toMatchObject({ state: 'lazy-shell' });
    expect(
      (runtimeStatus.data as { status: { generationId?: string } }).status.generationId,
    ).toBeUndefined();

    const indexPath = getPiwinSessionIndexPath(rootDir);
    const record = await getSessionRecord(indexPath, sessionId);
    expect(record?.scope).toEqual({ kind: 'general' });
    expect(record?.workingDirectory).toBe(getPiwinGeneralWorkspacePath(rootDir));
    expect(record?.projectPath).toBe('');

    const workspaceStats = await stat(getPiwinGeneralWorkspacePath(rootDir));
    expect(workspaceStats.isDirectory()).toBe(true);

    const prompted = await runtime.handleCommand({
      type: 'session/prompt',
      sessionId,
      input: { text: 'hello general' },
    });
    expect(prompted.success).toBe(true);
    await waitForGeneration(runtime, sessionId);

    // Wait for mock stream chunks
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(textDeltas.join('')).toContain('hello general');

    const generalList = await runtime.handleCommand({
      type: 'session/list',
      scope: { kind: 'general' },
    });
    expect(generalList.success).toBe(true);
    if (!generalList.success) throw new Error(generalList.error);
    const generalSessions = (generalList.data as { sessions: Array<{ id: string }> }).sessions;
    expect(generalSessions.some((item) => item.id === sessionId)).toBe(true);

    // Project list must not include general sessions
    const projectList = await runtime.handleCommand({
      type: 'session/list',
      projectPath: '/tmp/some-project',
    });
    expect(projectList.success).toBe(true);
    if (!projectList.success) throw new Error(projectList.error);
    const projectSessions = (projectList.data as { sessions: Array<{ id: string }> }).sessions;
    expect(projectSessions.some((item) => item.id === sessionId)).toBe(false);

    const fromStore = await listSessionsForProject(indexPath, { kind: 'general' });
    expect(fromStore.map((item) => item.id)).toContain(sessionId);

    await runtime.dispose();
  });

  it('fails closed when session index write fails', async () => {
    // Create a piwinRoot where sessions-index is a FILE, not a directory,
    // so upsertSessionRecord fails with ENOTDIR.
    const badRoot = await mkdtemp(join(tmpdir(), 'piwin-bad-root-'));
    await writeFile(join(badRoot, 'sessions-index'), 'blocker');
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const runtime = new HostRuntime({
        mode: 'sdk',
        mock: true,
        piwinRoot: badRoot,
      });
      // A durable session must not be acknowledged when its index row cannot
      // be written. This prevents a client from receiving a ghost session id.
      const result = await runtime.handleCommand({
        type: 'session/create',
        input: {
          projectPath: '/tmp/piwin-test-project',
        },
      });
      expect(result.success).toBe(false);
      expect(warnings).toEqual([]);
      await runtime.dispose();
    } finally {
      console.warn = originalWarn;
    }
  });
});

/**
 * Build a session with one completed mock turn whose assistant row carries a
 * persisted native context copy, then release all runtimes so a later
 * HostRuntime must cold-activate it.
 */
async function seedColdPromptSession(rootDir: string): Promise<string> {
  const runtime = new HostRuntime({ mode: 'sdk', mock: true, piwinRoot: rootDir });
  const created = await runtime.handleCommand({
    type: 'session/create',
    input: { projectPath: '/tmp/history-project', sessionName: 'history-demo' },
  });
  expect(created.success).toBe(true);
  if (!created.success) throw new Error(created.error);
  const sessionId = (created.data as { sessionId: string }).sessionId;

  const firstPrompt = await runtime.handleCommand({
    type: 'session/prompt',
    sessionId,
    input: { text: 'first question' },
  });
  expect(firstPrompt.success).toBe(true);

  // Wait for the assistant row and its native copy to be durable before the
  // runtime is disposed; the native write is fire-and-forget behind the push.
  const store = await openSessionTranscriptStore({
    dbPath: getPiwinSessionTranscriptDatabasePath(rootDir, sessionId),
    sessionId,
    projectPath: '/tmp/history-project',
  });
  try {
    let seeded = false;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      const assistantRow = await store.lastMessageByRole('assistant');
      if (assistantRow?.status === 'done') {
        const entries = await store.readNativeEntries(assistantRow.id);
        if (entries.length > 0) {
          seeded = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (!seeded) throw new Error('native copy never persisted for the seed turn');
  } finally {
    store.close();
  }
  await runtime.dispose();
  return sessionId;
}

/** Transcript polling helpers bound to one runtime + session. */
function coldPromptHelpers(
  runtime: HostRuntime,
  sessionId: string,
): {
  readMessages: () => Promise<Array<{ role: string; text: string }>>;
  assistantCount: (messages: Array<{ role: string; text: string }>) => number;
  waitForAssistant: (
    expectedCount: number,
    predicate: (text: string) => boolean,
  ) => Promise<string>;
} {
  const readMessages = async (): Promise<Array<{ role: string; text: string }>> => {
    const response = await runtime.handleCommand({ type: 'session/messages', sessionId });
    expect(response.success).toBe(true);
    if (!response.success) throw new Error(response.error);
    return (response.data as { messages: Array<{ role: string; text: string }> }).messages;
  };
  const assistantCount = (messages: Array<{ role: string; text: string }>): number =>
    messages.filter((message) => message.role === 'assistant').length;
  const waitForAssistant = async (
    expectedCount: number,
    predicate: (text: string) => boolean,
  ): Promise<string> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const messages = await readMessages();
      const assistantRows = messages.filter((message) => message.role === 'assistant');
      const lastAssistantText = assistantRows.at(-1)?.text;
      if (assistantRows.length >= expectedCount && lastAssistantText !== undefined) {
        if (predicate(lastAssistantText)) {
          return lastAssistantText;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('timed out waiting for assistant transcript message');
  };
  return { readMessages, assistantCount, waitForAssistant };
}

async function waitForPushType(pushes: string[], type: string): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline) {
    if (pushes.includes(type)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for push type ${type}`);
}

async function waitForContextUsage(runtime: HostRuntime, sessionId: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const resumed = await runtime.handleCommand({ type: 'session/resume', sessionId });
    if (resumed.success) {
      const contextUsage = (resumed.data as { contextUsage?: { totalTokens?: number } })
        .contextUsage;
      if (typeof contextUsage?.totalTokens === 'number' && contextUsage.totalTokens > 0) {
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for persisted context usage');
}

/** Test seam: the Host-owned residency controller (ADR 0040 §2). */
function residencyOf(
  runtime: HostRuntime,
): import('./sessions/session-runtime-residency-controller.js').SessionRuntimeResidencyController {
  return (
    runtime as unknown as {
      residencyController: import('./sessions/session-runtime-residency-controller.js').SessionRuntimeResidencyController;
    }
  ).residencyController;
}

/** Test seam: the active runtime generation for a session. */
function generationOf(runtime: HostRuntime, sessionId: string): string {
  const controller = (
    runtime as unknown as {
      runtimeController: import('./sessions/session-runtime-controller.js').SessionRuntimeController;
    }
  ).runtimeController;
  const generationId = controller.getStatus(sessionId).generationId;
  if (generationId === undefined) {
    throw new Error(`no runtime generation for ${sessionId}`);
  }
  return generationId;
}

async function waitForGeneration(runtime: HostRuntime, sessionId: string): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const generationId = (
      runtime as unknown as {
        runtimeController: import('./sessions/session-runtime-controller.js').SessionRuntimeController;
      }
    ).runtimeController.getStatus(sessionId).generationId;
    if (generationId !== undefined) {
      return generationId;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for runtime generation ${sessionId}`);
}

async function waitForResidency(
  runtime: HostRuntime,
  sessionId: string,
  expected: import('@piwin/contracts').SessionRuntimeResidency,
): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (residencyOf(runtime).getResidency(sessionId) === expected) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `timed out waiting for ${sessionId} residency ${expected}, last=${residencyOf(runtime).getResidency(sessionId)}`,
  );
}
