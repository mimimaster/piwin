// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MediaAttachmentRef } from '@piwin/contracts';
import { PiwinUiProvider } from '@piwin/ui-kit';
import { PIWIN_APPEARANCE_DARK } from '../theme/appearance-tokens';
import * as mediaUtils from '../media/media-utils';
import * as previewBitmap from '../media/media-preview-bitmap';
import * as externalUrl from '../platform/open-external-url';
import type { ChatMessageUi } from './chat-reducer';
import { ConversationResponseContent } from './conversation-response-content';
import { ChatMessageRow } from './chat-message-row';
import type { ChatMessageRowProps } from './chat-message-row-types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mountedRenders: Array<{ container: HTMLElement; root: Root }> = [];

async function mountWithProvider(node: ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRenders.push({ container, root });
  await act(async () => {
    root.render(<PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>{node}</PiwinUiProvider>);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return container;
}

function makeAttachment(
  id: string,
  sourceUrl: string,
  sourceTitle: string,
): MediaAttachmentRef {
  return {
    id,
    kind: 'media',
    path: `/tmp/piwin/media/s1/${id}.png`,
    mimeType: 'image/png',
    byteSize: 2048,
    source: 'generated',
    sourceUrl,
    sourceTitle,
  };
}

function makeChatRowProps(message: ChatMessageUi): ChatMessageRowProps {
  return {
    message,
    sessionId: 's1',
    messageIndex: 0,
    showStreamingCaret: false,
    isNew: false,
    streaming: false,
    activeSessionId: 's1',
    editingMessageId: null,
    lastUserMessageId: null,
    activeTheme: PIWIN_APPEARANCE_DARK,
    artifactThemeKey: 'dark',
    runRecordsById: {},
    activeRunId: null,
    permissionPrompt: null,
    workDetailsExpanded: 'collapsed',
    toolDensity: 'compact',
    showThinking: false,
    onInspectSubagent: undefined,
    artifactInlineEnabled: true,
    locale: 'en',
    composerCard: {} as ChatMessageRowProps['composerCard'],
  };
}

describe('Inline web image & deduplication acceptance', () => {
  beforeEach(() => {
    vi.spyOn(mediaUtils, 'resolveMediaPreviewUrl').mockResolvedValue('asset://img.png');
    vi.spyOn(previewBitmap, 'createLimitedPreviewUrlFromHref').mockResolvedValue({
      url: 'blob:inline-thumb',
      owned: true,
    });
  });

  afterEach(() => {
    for (const { container, root } of mountedRenders) {
      try {
        act(() => {
          root.unmount();
        });
        container.remove();
      } catch {
        // best effort
      }
    }
    mountedRenders.length = 0;
    vi.restoreAllMocks();
  });

  it('renders inline piwin-media with source attribution, deduplicates bottom tray, and emits no <p> nesting warnings in ConversationResponseContent', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const openSpy = vi.spyOn(externalUrl, 'openExternalLink').mockResolvedValue(true);

    const imgInline = makeAttachment('img-inline', 'https://www.nasa.gov/carina', 'NASA Carina');
    const imgTrailing = makeAttachment(
      'img-trailing',
      'https://example.com/deep-field',
      'Deep Field',
    );
    const message: ChatMessageUi = {
      id: 'm-conv-1',
      role: 'assistant',
      text: 'Here is the Carina Nebula:\n\n![Carina Nebula](piwin-media://img-inline)\n\nMore details below.',
      thinking: '',
      tools: [],
      attachments: [imgInline, imgTrailing],
      status: 'done',
    };

    const container = await mountWithProvider(
      <ConversationResponseContent
        message={message}
        sessionId="s1"
        messageIndex={0}
        showStreamingCaret={false}
        activeTheme={PIWIN_APPEARANCE_DARK}
        artifactThemeKey="dark"
        runRecordsById={{}}
        activeRunId={null}
        locale="en"
        artifactInlineEnabled
        renderMediaChrome
      />,
    );

    const inlineFigure = container.querySelector<HTMLElement>('[data-testid="md-inline-media"]');
    expect(inlineFigure).not.toBeNull();
    expect(inlineFigure?.getAttribute('data-piwin-media-id')).toBe('img-inline');
    expect(inlineFigure?.querySelector('.media-preview-toolbar')).toBeNull();
    expect(inlineFigure?.querySelector('.media-inline-footer-caption')?.textContent).toBe(
      'Carina Nebula',
    );

    const inlineSource = inlineFigure?.querySelector<HTMLButtonElement>(
      '[data-testid="media-preview-source"]',
    );
    expect(inlineSource?.textContent).toContain('nasa.gov');
    act(() => {
      inlineSource?.click();
    });
    expect(openSpy).toHaveBeenCalledWith('https://www.nasa.gov/carina');

    const bottomTray = container.querySelector<HTMLElement>('[data-testid="message-attachments"]');
    expect(bottomTray).not.toBeNull();
    expect(bottomTray?.getAttribute('data-attachment-count')).toBe('1');
    expect(bottomTray?.textContent).toContain('Deep Field');
    expect(bottomTray?.textContent).not.toContain('NASA Carina');

    const nestingWarnings = errorSpy.mock.calls.filter((args) =>
      String(args[0] ?? '').includes('cannot be a descendant of <p>'),
    );
    expect(nestingWarnings).toEqual([]);
  });

  it('hides the bottom tray in ChatMessageRow when every assistant attachment is placed inline', async () => {
    const imgOnly = makeAttachment('img-only', 'https://example.com/only', 'Only Source');
    const assistantMsg: ChatMessageUi = {
      id: 'm-agent-1',
      role: 'assistant',
      text: 'Summary:\n\n![Only Image](piwin-media://img-only)',
      thinking: '',
      tools: [],
      attachments: [imgOnly],
      status: 'done',
    };

    const container = await mountWithProvider(
      <ChatMessageRow {...makeChatRowProps(assistantMsg)} />,
    );
    expect(container.querySelector('[data-testid="md-inline-media"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="message-attachments"]')).toBeNull();
  });

  it('keeps user attachments intact even if user prose mentions piwin-media://', async () => {
    const userImg: MediaAttachmentRef = {
      id: 'user-img-1',
      kind: 'media',
      path: '/tmp/piwin/media/s1/user-img-1.png',
      mimeType: 'image/png',
      byteSize: 512,
      source: 'paste',
      name: 'user-pic.png',
    };
    const userMsg: ChatMessageUi = {
      id: 'm-user-1',
      role: 'user',
      text: 'Compare with ![ref](piwin-media://user-img-1)',
      thinking: '',
      tools: [],
      attachments: [userImg],
      status: 'done',
    };

    const container = await mountWithProvider(<ChatMessageRow {...makeChatRowProps(userMsg)} />);
    const userTray = container.querySelector<HTMLElement>('[data-testid="message-attachments"]');
    expect(userTray).not.toBeNull();
    expect(userTray?.getAttribute('data-attachment-role')).toBe('user');
    expect(userTray?.getAttribute('data-attachment-count')).toBe('1');
  });
});
