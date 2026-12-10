import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PromptContextRef, SessionTranscriptMessage } from '@piwin/contracts';
import {
  listBoundedFolderForRef,
  readBoundedFileForRef,
  resolvePromptContextRefs,
} from './resolve-prompt-context-refs.js';

function emptyDeps() {
  return {
    loadTranscriptMessages: async (): Promise<SessionTranscriptMessage[]> => [],
  };
}

describe('resolvePromptContextRefs', () => {
  it('formats selection refs with path range or label fallback', async () => {
    const withPath: PromptContextRef = {
      kind: 'selection',
      relativePath: 'src/a.ts',
      lineStart: 2,
      lineEnd: 4,
      snapshotText: 'const value = 1;',
      label: 'ignored-when-path',
    };
    const bare: PromptContextRef = {
      kind: 'selection',
      snapshotText: 'plain selection',
      label: 'clipboard',
    };
    const text = await resolvePromptContextRefs(emptyDeps(), [withPath, bare]);
    expect(text).toContain('<context_ref type="selection" location="src/a.ts:2-4">');
    expect(text).toContain('const value = 1;');
    expect(text).toContain('<context_ref type="selection" location="clipboard">');
    expect(text).toContain('plain selection');
  });

  it('bounds selection snapshot text to 8000 chars', async () => {
    const huge = 'x'.repeat(12_000);
    const text = await resolvePromptContextRefs(emptyDeps(), [
      { kind: 'selection', snapshotText: huge, label: 'big' },
    ]);
    const body = text.split('\n').slice(1, -1).join('\n');
    expect(body.length).toBe(8000);
  });

  it('resolves main-message and side-chat-message from transcript deps', async () => {
    const deps = {
      loadTranscriptMessages: async (sessionId: string): Promise<SessionTranscriptMessage[]> => {
        if (sessionId === 'main-1') {
          return [
            {
              id: 'm1',
              role: 'assistant',
              text: 'main body',
              createdAt: '2026-08-08T00:00:00.000Z',
              status: 'done',
            },
          ];
        }
        if (sessionId === 'side-1') {
          return [
            {
              id: 's1',
              role: 'assistant',
              text: 'side body',
              createdAt: '2026-08-08T00:00:00.000Z',
              status: 'done',
            },
          ];
        }
        return [];
      },
    };
    const text = await resolvePromptContextRefs(deps, [
      {
        kind: 'main-message',
        sourceSessionId: 'main-1',
        messageId: 'm1',
        label: 'Main',
      },
      {
        kind: 'side-chat-message',
        sideChatSessionId: 'side-1',
        messageId: 's1',
        label: 'Side',
      },
    ]);
    expect(text).toContain('<context_ref type="main_message" label="Main">');
    expect(text).toContain('main body');
    expect(text).toContain('<context_ref type="side_chat_message" label="Side">');
    expect(text).toContain('side body');
  });

  it('reads file refs under project root and rejects path escape', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-ref-'));
    await writeFile(join(root, 'hello.ts'), 'export const n = 1;\n', 'utf8');
    const ok = await readBoundedFileForRef(root, 'hello.ts');
    expect(ok).toContain('export const n = 1;');
    const escaped = await readBoundedFileForRef(root, '../outside.ts');
    expect(escaped).toBeUndefined();
    const resolved = await resolvePromptContextRefs(emptyDeps(), [
      {
        kind: 'file',
        projectPath: root,
        relativePath: 'hello.ts',
        lineStart: 1,
        label: 'hello',
      },
    ]);
    expect(resolved).toContain('<context_ref type="file" path="hello.ts:1">');
    expect(resolved).toContain('export const n = 1;');
  });

  it('lists one folder level with trailing slash for directories', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-folder-'));
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'a.ts'), 'a', 'utf8');
    await mkdir(join(root, 'src', 'nested'));
    await writeFile(join(root, 'src', 'nested', 'b.ts'), 'b', 'utf8');
    await mkdir(join(root, 'src', 'node_modules'));
    const listing = await listBoundedFolderForRef(root, 'src');
    expect(listing).toBeDefined();
    expect(listing).toContain('- a.ts');
    expect(listing).toContain('- nested/');
    expect(listing).not.toContain('node_modules');
    expect(listing).not.toContain('b.ts');
    const resolved = await resolvePromptContextRefs(emptyDeps(), [
      {
        kind: 'folder',
        projectPath: root,
        relativePath: 'src',
        label: 'src/',
      },
    ]);
    expect(resolved).toContain('<context_ref type="folder" path="src">');
    expect(resolved).toContain('- a.ts');
  });

  it('rejects file refs whose project root is not registered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-ref-unregistered-'));
    await writeFile(join(root, 'secret.txt'), 'secret-body', 'utf8');
    const deps = {
      loadTranscriptMessages: async (): Promise<SessionTranscriptMessage[]> => [],
      isRegisteredProjectRoot: async (projectPath: string): Promise<boolean> => {
        expect(projectPath).toBe(root);
        return false;
      },
    };
    const text = await resolvePromptContextRefs(deps, [
      { kind: 'file', projectPath: root, relativePath: 'secret.txt', label: 's' },
    ]);
    expect(text).not.toContain('secret-body');
  });

  it('rejects folder refs whose project root is not registered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-ref-folder-unreg-'));
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'a.ts'), 'a', 'utf8');
    const deps = {
      loadTranscriptMessages: async (): Promise<SessionTranscriptMessage[]> => [],
      isRegisteredProjectRoot: async (): Promise<boolean> => false,
    };
    const text = await resolvePromptContextRefs(deps, [
      { kind: 'folder', projectPath: root, relativePath: 'src', label: 'src/' },
    ]);
    expect(text).not.toContain('a.ts');
  });

  it('readBoundedFileForRef honors the optional registered-root check', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-ref-direct-'));
    await writeFile(join(root, 'a.ts'), 'body', 'utf8');
    const blocked = await readBoundedFileForRef(root, 'a.ts', async () => false);
    expect(blocked).toBeUndefined();
    const allowed = await readBoundedFileForRef(root, 'a.ts', async () => true);
    expect(allowed).toContain('body');
  });

  it('keeps a path-only context_ref block for binary workspace files like .zip', async () => {
    const root = await mkdtemp(join(tmpdir(), 'piwin-ctx-ref-bin-'));
    await writeFile(join(root, 'bundle.zip'), new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]));
    const text = await resolvePromptContextRefs(emptyDeps(), [
      {
        kind: 'file',
        projectPath: root,
        relativePath: 'bundle.zip',
        label: 'bundle.zip',
      },
    ]);
    expect(text).toContain('<context_ref type="file" path="bundle.zip" size="6">');
    expect(text).toContain('file reference only');
  });

  it('resolves a session-handoff ref through the summary loader', async () => {
    const ref: PromptContextRef = {
      kind: 'session-handoff',
      sessionId: 'next',
      sourceSessionId: 'prev',
      label: 'Handoff summary',
    };
    const text = await resolvePromptContextRefs(
      { ...emptyDeps(), loadHandoffSummary: async (id) => (id === 'next' ? 'Goal: ship it.' : undefined) },
      [ref],
    );
    expect(text).toBe('<context_ref type="session_handoff" label="Handoff summary">\nGoal: ship it.\n</context_ref>');
  });

  it('reports a session-handoff ref whose summary is unavailable', async () => {
    const diagnostics: string[] = [];
    const text = await resolvePromptContextRefs(
      { ...emptyDeps(), loadHandoffSummary: async () => undefined, onDiagnostic: (m) => diagnostics.push(m) },
      [{ kind: 'session-handoff', sessionId: 'next', sourceSessionId: 'prev', label: 'Handoff summary' }],
    );
    expect(text).toBe('');
    expect(diagnostics).toEqual(['context ref missing: kind=session-handoff session=next source=prev']);
  });

  it('formats error/diff/terminal snapshot kinds', async () => {
    const text = await resolvePromptContextRefs(emptyDeps(), [
      {
        kind: 'error',
        title: 'TS2322',
        detail: 'Type string is not assignable',
        label: 'err',
      },
      {
        kind: 'diff',
        projectPath: '/tmp/p',
        snapshotText: '--- a\n+++ b',
        label: 'd',
      },
      {
        kind: 'terminal-output',
        snapshotText: 'pnpm test failed',
        label: 'term',
      },
    ]);
    expect(text).toContain('<context_ref type="error" title="TS2322">');
    expect(text).toContain('<context_ref type="diff" label="d">');
    expect(text).toContain('<context_ref type="terminal_output" label="term">');
  });

  it('prefers direct message lookup over the tail scan', async () => {
    const deps = {
      loadTranscriptMessages: async (): Promise<SessionTranscriptMessage[]> => {
        // Old message is not in the newest tail — the direct lookup must win.
        return [];
      },
      loadTranscriptMessage: async (
        sessionId: string,
        messageId: string,
      ): Promise<SessionTranscriptMessage | undefined> => {
        expect(sessionId).toBe('main-1');
        if (messageId !== 'old-msg') return undefined;
        return {
          id: 'old-msg',
          role: 'assistant',
          text: 'old body',
          createdAt: '2026-08-01T00:00:00.000Z',
          status: 'done',
        };
      },
    };
    const text = await resolvePromptContextRefs(deps, [
      {
        kind: 'main-message',
        sourceSessionId: 'main-1',
        messageId: 'old-msg',
        label: 'Old',
      },
    ]);
    expect(text).toContain('<context_ref type="main_message" label="Old">');
    expect(text).toContain('old body');
  });

  it('formats a knowledge selection without Host folder paths', async () => {
    const diagnostics: string[] = [];
    const text = await resolvePromptContextRefs(
      { ...emptyDeps(), onDiagnostic: (message) => diagnostics.push(message) },
      [
        {
          kind: 'knowledge-selection',
          baseId: 'base-notes',
          scope: 'selection',
          relativePath: 'notes/sleep-debt.md',
          lineStart: 3,
          lineEnd: 5,
          snapshotText: 'Replay during sleep moves the trace.',
          label: 'notes/sleep-debt.md · 3–5',
        },
      ],
    );
    expect(text).toContain(
      '<context_ref type="knowledge_selection" scope="selection" base="base-notes" location="notes/sleep-debt.md:3-5">',
    );
    expect(text).toContain('Replay during sleep moves the trace.');
    expect(text).not.toMatch(/\/Users\/|C:\\|folderPath/);
    expect(diagnostics).toEqual([]);
  });

  it('rejects an escaped knowledge path and does not leak it', async () => {
    const diagnostics: string[] = [];
    const text = await resolvePromptContextRefs(
      { ...emptyDeps(), onDiagnostic: (message) => diagnostics.push(message) },
      [
        {
          kind: 'knowledge-selection',
          baseId: 'base-notes',
          scope: 'selection',
          relativePath: '../secrets/key.md',
          lineStart: 1,
          snapshotText: 'should not appear',
          label: 'escaped',
        },
      ],
    );
    expect(text).toBe('');
    expect(text).not.toContain('should not appear');
    expect(diagnostics.join('\n')).toContain('kind=knowledge-selection');
    expect(diagnostics.join('\n')).toContain('base=base-notes');
    expect(diagnostics.join('\n')).not.toContain('..');
    expect(diagnostics.join('\n')).not.toContain('/Users');
  });

  it('rejects an inverted knowledge line range', async () => {
    const diagnostics: string[] = [];
    const text = await resolvePromptContextRefs(
      { ...emptyDeps(), onDiagnostic: (message) => diagnostics.push(message) },
      [
        {
          kind: 'knowledge-selection',
          baseId: 'base-notes',
          scope: 'page',
          relativePath: 'notes/aging.md',
          lineStart: 9,
          lineEnd: 2,
          snapshotText: 'inverted',
          label: 'notes/aging.md',
        },
      ],
    );
    expect(text).toBe('');
    expect(diagnostics.join('\n')).toContain('rejected');
  });

  it('uses a Host re-read over the client snapshot when one is provided', async () => {
    const text = await resolvePromptContextRefs(
      {
        ...emptyDeps(),
        readKnowledgeSelection: async () => 'from disk, not the snapshot',
      },
      [
        {
          kind: 'knowledge-selection',
          baseId: 'base-notes',
          scope: 'selection',
          relativePath: 'notes/aging.md',
          lineStart: 1,
          snapshotText: 'stale client snapshot',
          label: 'notes/aging.md · 1',
        },
      ],
    );
    expect(text).toContain('from disk, not the snapshot');
    expect(text).not.toContain('stale client snapshot');
  });

  it('rejects a knowledge selection whose re-read fails', async () => {
    const diagnostics: string[] = [];
    const text = await resolvePromptContextRefs(
      {
        ...emptyDeps(),
        onDiagnostic: (message) => diagnostics.push(message),
        readKnowledgeSelection: async () => undefined,
      },
      [
        {
          kind: 'knowledge-selection',
          baseId: 'base-notes',
          scope: 'selection',
          relativePath: 'notes/gone.md',
          lineStart: 1,
          snapshotText: 'gone from disk',
          label: 'notes/gone.md · 1',
        },
      ],
    );
    expect(text).toBe('');
    expect(diagnostics.join('\n')).toContain('missing');
    expect(diagnostics.join('\n')).not.toContain('gone.md');
  });
});
