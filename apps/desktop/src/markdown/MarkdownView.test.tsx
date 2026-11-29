// @vitest-environment happy-dom
/**
 * MarkdownView artifact preview policy coverage (design §7, §12).
 * Uses the same happy-dom + createRoot + act pattern as settings-shell.test.tsx.
 */
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as artifact from '@piwin/artifact';
import { createDefaultArtifactTheme } from '@piwin/artifact';
import { PiwinUiProvider } from '@piwin/ui-kit';
import { PIWIN_APPEARANCE_DARK } from '../theme/appearance-tokens';
import { loadKatex } from './markdown-math.js';
import { loadStreamdownMathPlugin } from './streamdown-math-plugin.js';
import { MarkdownView, STREAMDOWN_IMMEDIATE_STREAMING } from './MarkdownView';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mountedMarkdownRenders: Array<{ container: HTMLElement; root: Root }> = [];

const ARTIFACT_HTML_FENCE = '```artifact-html\n<div><h1>Hi</h1></div>\n```';
const INTERACTIVE_ARTIFACT_HTML_FENCE =
  '```artifact-html\n<button id="count">0</button><script>count.onclick=()=>count.textContent="1"</script>\n```';
const CANVAS_ARTIFACT_FENCE =
  '```artifact-html title="Wide workspace" surface="canvas"\n<div>Wide</div>\n```';
const PLAIN_HTML_FENCE = '```html\n<div class="card"><p>Hello</p></div>\n```';
const FULL_HTML_DOCUMENT_FENCE = [
  '```html',
  '<!DOCTYPE html><html><head><title>Ink</title></head><body><main>App</main></body></html>',
  '```',
].join('\n');
const VIEWPORT_ARTIFACT_FENCE = [
  '```artifact-html',
  '<div style="height:100vh">Stage</div>',
  '```',
].join('\n');
const FLASHCARD_FENCE =
  '```html\n<div class="piwin-flashcard" data-card-id="card-abc12345-xyz"></div>\n```';
const MERMAID_FENCE = '```mermaid\ngraph TD\nA-->B\n```';
const SVG_FENCE = '```svg\n<svg viewBox="0 0 100 60"><circle cx="50" cy="30" r="20" /></svg>\n```';
const HIDDEN_IFRAME_SOURCE = [
  '<iframe src="http://www.example.com"',
  '        style="position:fixed;top:0;left:-1000px;',
  '               pointer-events:none;border:0"></iframe>',
].join('\n');

function renderMarkdown(node: ReactElement): { container: HTMLElement; root: Root } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>{node}</PiwinUiProvider>);
  });
  const render = { container, root };
  mountedMarkdownRenders.push(render);
  return render;
}

function unmountMarkdown(render: { container: HTMLElement; root: Root }): void {
  const index = mountedMarkdownRenders.indexOf(render);
  if (index >= 0) {
    mountedMarkdownRenders.splice(index, 1);
  }
  try {
    act(() => {
      render.root.unmount();
    });
  } catch {
    // Root may already have been unmounted by the test body.
  }
  render.container.remove();
}

function cleanupMountedMarkdownRenders(): void {
  while (mountedMarkdownRenders.length > 0) {
    const render = mountedMarkdownRenders.pop();
    if (render) {
      unmountMarkdown(render);
    }
  }
}

/** Open an Inline artifact's overflow menu; Radix opens it on pointerdown. */
function openArtifactMoreMenu(container: HTMLElement): void {
  const trigger = container.querySelector<HTMLButtonElement>('[data-testid="artifact-more-actions"]');
  expect(trigger).not.toBeNull();
  act(() => {
    trigger?.dispatchEvent(
      new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
    );
  });
}

/** The menu content portals to document.body, outside the render container. */
function artifactMenuItem(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function chooseArtifactMenuItem(container: HTMLElement, testId: string): void {
  openArtifactMoreMenu(container);
  const item = artifactMenuItem(testId);
  expect(item).not.toBeNull();
  act(() => item?.click());
}

async function flushMarkdownEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('MarkdownView artifact preview policy', () => {
  beforeAll(async () => {
    await Promise.all([loadKatex(), loadStreamdownMathPlugin()]);
  });

  let previousActEnvironment: boolean | undefined;

  beforeEach(() => {
    previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    cleanupMountedMarkdownRenders();
    vi.restoreAllMocks();
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });

  it('paints later streaming tokens on the live Streamdown tree', () => {
    expect(STREAMDOWN_IMMEDIATE_STREAMING).toEqual({ duration: 0, stagger: 0 });
    const { container, root } = renderMarkdown(
      <MarkdownView text="first token" renderingPhase="streaming" />,
    );
    expect(container.textContent).toContain('first token');

    act(() => {
      root.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <MarkdownView text="first token, second token" renderingPhase="streaming" />
        </PiwinUiProvider>,
      );
    });

    expect(container.textContent).toContain('first token, second token');
  });

  it('repairs incomplete markdown while streaming instead of snapping a finished document', () => {
    const { container } = renderMarkdown(
      <MarkdownView text="This is **partial" renderingPhase="streaming" />,
    );
    expect(container.textContent).toContain('partial');
    expect(container.textContent).not.toContain('**');
  });

  it('does not inject Streamdown animate word spans while tokens are live', () => {
    const { container } = renderMarkdown(
      <MarkdownView text="Hello streaming token" renderingPhase="streaming" />,
    );
    expect(container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it('drops the live caret class after the same mount completes and keeps the text', () => {
    const { container, root } = renderMarkdown(
      <MarkdownView text="stable tail" renderingPhase="streaming" />,
    );
    expect(container.querySelector('.markdown')?.classList.contains('has-stream-caret')).toBe(true);

    act(() => {
      root.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <MarkdownView text="stable tail" renderingPhase="completed" />
        </PiwinUiProvider>,
      );
    });

    expect(container.textContent).toContain('stable tail');
    expect(container.querySelector('.markdown')?.classList.contains('has-stream-caret')).toBe(
      false,
    );
  });

  it('capability off: artifact-html fence stays ordinary source code when artifactInlineEnabled is false', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={ARTIFACT_HTML_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
  });

  it('capability off: plain html fence renders as ordinary code, no Preview', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={PLAIN_HTML_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
  });

  it.each(['html', 'htm', 'svg'])('keeps blocked native %s examples as ordinary source', (language) => {
    const source = language === 'svg'
      ? '<svg><image href="https://example.com/image.svg" /></svg>'
      : HIDDEN_IFRAME_SOURCE;
    const { container } = renderMarkdown(
      <MarkdownView
        text={`代码示例：\n\n\`\`\`${language}\n${source}\n\`\`\``}
        renderingPhase="completed"
        artifactInlineEnabled
      />,
    );

    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect([...container.querySelectorAll('.md-code-line-text')].map((line) => line.textContent).join('\n')).toBe(source);
    expect(container.querySelector('[data-testid="code-copy-button"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-download-button"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-blocked"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-frame"]')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('keeps blocked native source quiet from streaming through completion', () => {
    const text = `\`\`\`html\n${HIDDEN_IFRAME_SOURCE}`;
    const { container, root } = renderMarkdown(
      <MarkdownView text={text} renderingPhase="streaming" />,
    );
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-blocked"]')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();

    for (const completedText of [text, `${text}\n\`\`\``]) {
      act(() => {
        root.render(
          <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
            <MarkdownView text={completedText} renderingPhase="completed" />
          </PiwinUiProvider>,
        );
      });
      expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="artifact-blocked"]')).toBeNull();
      expect(container.querySelector('[data-testid="artifact-source-incomplete"]')).toBeNull();
      expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
      expect(container.querySelector('iframe')).toBeNull();
    }
  });

  it('still explains blocked external resources on an explicit artifact', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={`\`\`\`artifact-html\n${HIDDEN_IFRAME_SOURCE}\n\`\`\``}
        renderingPhase="completed"
      />,
    );

    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-blocked"]')?.textContent).toContain(
      'blocked-external-resource',
    );
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('default mode: completed static HTML renders directly in transcript flow', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    const wrapper = container.querySelector('.artifact-with-source');
    expect(wrapper?.classList.contains('artifact-with-source--preview')).toBe(true);
    // Actions sit in a row below the artifact, not over it.
    const actions = wrapper?.querySelector('.artifact-floating-actions');
    expect(actions).not.toBeNull();
    expect(actions?.previousElementSibling?.classList.contains('artifact-preview-surface')).toBe(true);
    expect(wrapper?.querySelector('.artifact-preview-surface .artifact-frame')).not.toBeNull();
    expect(wrapper?.querySelector('.artifact-frame .artifact-frame-actions')).toBeNull();
    expect(wrapper?.querySelector('.artifact-frame')?.getAttribute('data-artifact-renderer')).toBe(
      'static-flow',
    );
    expect(wrapper?.querySelector('[data-testid="artifact-static"]')).not.toBeNull();
    expect(wrapper?.querySelector('iframe')).toBeNull();
  });

  it('renders a tag-form artifact as an artifact instead of escaped HTML text', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={'排查如下：\n\n<artifact-html title="排查" style="host">\n<style>.ctf{color:red}</style>\n<div class="ctf"><h1>Hi</h1></div>\n</artifact-html>\n\n以上。'}
        renderingPhase="completed"
      />,
    );
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    expect(container.textContent).not.toContain('<artifact-html');
    expect(container.textContent).not.toContain('.ctf{color:red}');
    expect(container.textContent).toContain('以上。');
  });

  it('previews a settled open Inline fence with an incomplete-output warning', async () => {
    const materialize = vi.spyOn(artifact, 'materializeArtifact');
    const { container } = renderMarkdown(
      <MarkdownView
        text={'```artifact-html\n<main>Visible portion</main><script>const broken = ['}
        renderingPhase="completed"
        locale="zh-CN"
      />,
    );

    await flushMarkdownEffects();
    expect(container.querySelector('[data-testid="artifact-source-incomplete"]')?.textContent ?? '').toContain('输出未完成');
    expect(container.querySelector('.artifact-frame')?.getAttribute('data-artifact-renderer')).toBe('sandbox');
    const plan = materialize.mock.results.find((result) => result.type === 'return')?.value;
    expect(plan?.document.kind).toBe('sandbox');
    if (plan?.document.kind === 'sandbox') {
      expect(plan.document.srcdoc).toContain('Visible portion');
    }
    chooseArtifactMenuItem(container, 'artifact-show-code');
    expect(container.querySelector('[data-testid="code-fence-source"]')?.textContent).toContain('const broken');
    expect(container.querySelector('[data-testid="artifact-source-incomplete"]')).not.toBeNull();
  });

  it('keeps the Canvas launcher available for a settled open fence', () => {
    const onOpenArtifactCanvas = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={'```artifact-html surface="canvas"\n<div>unfinished'}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-open', messageId: 'message-open' }}
        onOpenArtifactCanvas={onOpenArtifactCanvas}
      />,
    );

    expect(container.querySelector('[data-testid="artifact-source-incomplete"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('.artifact-canvas-launcher-source')?.textContent).toContain('unfinished');
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="artifact-canvas-open"]')?.click());
    expect(onOpenArtifactCanvas).toHaveBeenCalledWith(expect.objectContaining({ sourceIncomplete: true }));
  });

  it('promotes an Inline artifact to Canvas as the same fence on its own channel', async () => {
    const onOpenArtifactCanvas = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={ARTIFACT_HTML_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-promote', messageId: 'message-promote' }}
        onOpenArtifactCanvas={onOpenArtifactCanvas}
      />,
    );
    await flushMarkdownEffects();
    const open = container.querySelector<HTMLButtonElement>('[data-testid="artifact-open-canvas"]');
    expect(open).not.toBeNull();
    act(() => open?.click());
    expect(onOpenArtifactCanvas).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'canvas:session-promote:message-promote:0',
        surface: 'canvas',
        channelId: 'message-promote-artifact-0:canvas',
      }),
    );
    const target = onOpenArtifactCanvas.mock.calls[0]?.[0];
    expect(target.intent.layout).toBe('canvas');
    // The Inline copy stays in the transcript.
    expect(container.querySelector('[data-artifact-id="message-promote-artifact-0"]')).not.toBeNull();
  });

  it('offers no Canvas promotion without an origin or Canvas handler', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('[data-testid="artifact-open-canvas"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-open-fullscreen"]')).not.toBeNull();
  });

  it('opens an Inline artifact fullscreen and exits with Esc', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    await flushMarkdownEffects();
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="artifact-open-fullscreen"]')?.click());
    await flushMarkdownEffects();
    const overlay = document.querySelector('[data-testid="artifact-fullscreen-overlay"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.querySelector('.artifact-frame')?.getAttribute('data-artifact-layout')).toBe('canvas');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="artifact-fullscreen-overlay"]')).toBeNull();
  });

  it('preview overlay downloads original model HTML, never srcdoc', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:artifact-source');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickAnchor = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    expect(container.querySelector('[data-testid="artifact-download-source"]')).toBeNull();
    openArtifactMoreMenu(container);
    const download = artifactMenuItem('artifact-download-source');
    expect(download).not.toBeNull();
    expect(download?.textContent).toContain('Download HTML');
    expect(download?.hasAttribute('data-disabled')).toBe(false);

    act(() => {
      download?.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    const downloaded = await (blob as Blob).text();
    expect(downloaded).toContain('<h1>Hi</h1>');
    expect(downloaded).not.toContain('piwin-artifact');
    expect(downloaded).not.toContain('<iframe');
    expect(clickAnchor).toHaveBeenCalledOnce();
    const anchor = clickAnchor.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(anchor.download).toBe('HTML-UI.html');

    createObjectURL.mockRestore();
    clickAnchor.mockRestore();
  });

  it('assigns distinct canonical ordinals to two artifact fences', () => {
    const text = [
      '```artifact-html title="First"',
      '<section><h1>One</h1></section>',
      '```',
      '',
      '```artifact-html title="Second"',
      '<section><h1>Two</h1></section>',
      '```',
    ].join('\n');
    const { container } = renderMarkdown(
      <MarkdownView
        text={text}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-two', messageId: 'message-two' }}
      />,
    );
    const ids = [...container.querySelectorAll('[data-artifact-id]')].map((element) =>
      element.getAttribute('data-artifact-id'),
    );
    expect(ids).toEqual(['message-two-artifact-0', 'message-two-artifact-1']);
  });

  it('materializes only when the selected presentation will mount', () => {
    const spy = vi.spyOn(artifact, 'materializeArtifact');
    renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
      />,
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockClear();

    renderMarkdown(
      <MarkdownView
        text={FULL_HTML_DOCUMENT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-full', messageId: 'message-full' }}
        onOpenArtifactCanvas={vi.fn()}
      />,
    );
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();

    renderMarkdown(
      <MarkdownView
        text={ARTIFACT_HTML_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockClear();

    renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('routes an explicit Canvas fence to a launcher with stable message origin', () => {
    const onOpenArtifactCanvas = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={onOpenArtifactCanvas}
      />,
    );

    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('.artifact-canvas-launcher-title')?.textContent).toContain(
      'Wide workspace',
    );
    expect(container.querySelector('.artifact-frame')).toBeNull();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="artifact-canvas-open"]')?.click();
    });
    expect(onOpenArtifactCanvas).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        messageId: 'message-2',
        surface: 'canvas',
        title: 'Wide workspace',
      }),
    );
  });

  it('code-first does not hide an explicit Canvas launcher', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactCodeFirst
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('keeps completed JavaScript content inside the sandbox iframe', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={INTERACTIVE_ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('.artifact-frame')?.getAttribute('data-artifact-renderer')).toBe(
      'sandbox',
    );
    expect(container.querySelector('iframe.artifact-iframe')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-static"]')).toBeNull();
  });

  it('keeps an open Canvas fence as source in the transcript while streaming', () => {
    const openCanvasFence = [
      '```artifact-html title="Wide workspace" surface="canvas"',
      '<div>Wide',
    ].join('\n');
    const { container } = renderMarkdown(
      <MarkdownView
        text={openCanvasFence}
        renderingPhase="streaming"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-testid="code-fence-streaming"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-download-button"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('folds a closed Canvas fence to the launcher when phase is still streaming', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="streaming"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('canvas survives Inline being off: a Canvas fence still folds to its launcher', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
        artifactInlineEnabled={false}
        artifactCanvasEnabled={true}
      />,
    );

    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('canvas off: the same fence degrades to source and never mounts a frame', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={CANVAS_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-1', messageId: 'message-2' }}
        onOpenArtifactCanvas={vi.fn()}
        artifactInlineEnabled={true}
        artifactCanvasEnabled={false}
      />,
    );

    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
    expect(container.querySelector('.artifact-with-source')).toBeNull();
  });

  it('Inline off keeps an ordinary Inline fence as source without a dead Preview action', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={ARTIFACT_HTML_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
        artifactCanvasEnabled={true}
      />,
    );

    expect(container.querySelector('iframe.artifact-iframe')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
  });

  it('routes a titled Canvas document fence to the launcher when completed', () => {
    const pelicanFence = [
      '```artifact-html title="2D 鹈鹕骑自行车动画 (Pelican on a Bicycle)" surface="canvas"',
      '<!DOCTYPE html>',
      '<html lang="zh-CN"><body><main>骑行</main></body></html>',
      '```',
    ].join('\n');
    const { container } = renderMarkdown(
      <MarkdownView
        text={pelicanFence}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-pelican', messageId: 'message-pelican' }}
        onOpenArtifactCanvas={vi.fn()}
        locale="zh-CN"
      />,
    );

    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).not.toBeNull();
    expect(container.querySelector('.artifact-canvas-launcher-title')?.textContent).toContain(
      '鹈鹕骑自行车',
    );
    expect(container.querySelector('[data-testid="code-fence-source"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('code-first mode (artifactCodeFirst=true): artifact-html fence shows Preview button first', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
  });

  it('streaming mode materializes live Artifact preview (owi-style)', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="streaming" />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).toBeNull();
  });

  it('keeps the same Artifact frame across real Markdown streaming deltas', async () => {
    const firstText = [
      '```artifact-html',
      '<style>.card { padding: 12px; }</style><div class="card"><p>Hel',
    ].join('\n');
    const nextText = [
      '```artifact-html',
      '<style>.card { padding: 12px; }</style><div class="card"><p>Hello world</p><section>Next',
    ].join('\n');
    const { container, root } = renderMarkdown(
      <MarkdownView
        text={firstText}
        renderingPhase="streaming"
        artifactTheme={createDefaultArtifactTheme('dark')}
        artifactOrigin={{ sessionId: 's1', messageId: 'm-stream-stable' }}
      />,
    );
    await flushMarkdownEffects();
    const firstHost = container.querySelector<HTMLElement>('[data-testid="artifact-stream-live"]');
    const firstId = firstHost?.getAttribute('data-artifact-id');
    expect(firstHost).not.toBeNull();
    expect(firstId).toBe('m-stream-stable-artifact-0');

    act(() => {
      root.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <MarkdownView
            text={nextText}
            renderingPhase="streaming"
            artifactTheme={createDefaultArtifactTheme('dark')}
            artifactOrigin={{ sessionId: 's1', messageId: 'm-stream-stable' }}
          />
        </PiwinUiProvider>,
      );
    });
    await flushMarkdownEffects();

    const secondHost = container.querySelector<HTMLElement>('[data-testid="artifact-stream-live"]');
    expect(secondHost).toBe(firstHost);
    expect(secondHost?.getAttribute('data-artifact-id')).toBe('m-stream-stable-artifact-0');
  });

  it('replaces the temporary streaming sandbox with static natural flow on completion', async () => {
    const streamingText = [
      '```artifact-html',
      '<style>.card { padding: 12px; }</style><div class="card"><p>Hel',
    ].join('\n');
    const completedText = [
      '```artifact-html',
      '<style>.card { padding: 12px; }</style><div class="card"><p>Hello</p></div>',
      '```',
    ].join('\n');
    const { container, root } = renderMarkdown(
      <MarkdownView
        text={streamingText}
        renderingPhase="streaming"
        artifactOrigin={{ sessionId: 's1', messageId: 'm-stream-final' }}
      />,
    );
    await flushMarkdownEffects();
    const streamingFrame = container.querySelector<HTMLElement>('.artifact-frame');
    expect(streamingFrame).not.toBeNull();

    act(() => {
      root.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <MarkdownView
            text={completedText}
            renderingPhase="completed"
            artifactOrigin={{ sessionId: 's1', messageId: 'm-stream-final' }}
          />
        </PiwinUiProvider>,
      );
    });
    await flushMarkdownEffects();

    const completedFrame = container.querySelector<HTMLElement>('.artifact-frame');
    expect(completedFrame).not.toBe(streamingFrame);
    expect(completedFrame?.getAttribute('data-artifact-renderer')).toBe('static-flow');
    expect(container.querySelector('[data-testid="artifact-static"]')).not.toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('ordinary HTML with data-card-id does not hijack capability-off source rendering', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={FLASHCARD_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    expect(container.querySelector('[data-testid="flashcard-preview-card"]')).toBeNull();
    expect(container.querySelector('[data-testid="chat-flashcard"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('ordinary HTML with data-card-id stays generic Artifact content', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={FLASHCARD_FENCE} renderingPhase="completed" />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('[data-testid="flashcard-preview-card"]')).toBeNull();
    expect(container.querySelector('[data-testid="chat-flashcard"]')).toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
  });

  it('mermaid still renders (mounts MermaidBlock) when capability off', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={MERMAID_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    // MermaidBlock is mounted (not the streaming source fallback).
    expect(container.querySelector('[data-testid="mermaid-stream-source"]')).toBeNull();
  });

  it('capability off: svg fence stays ordinary source code when artifactInlineEnabled is false', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={SVG_FENCE} renderingPhase="completed" artifactInlineEnabled={false} />,
    );
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
  });

  it('code-first mode: svg fence shows a Preview SVG toggle', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={SVG_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    const toggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(toggle).not.toBeNull();
    expect(toggle?.textContent).toContain('Preview SVG');
  });

  it('streams native SVG directly as an Inline Artifact', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={SVG_FENCE} renderingPhase="streaming" />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).toBeNull();
  });

  it('streams an incomplete native SVG through the safe Inline preview', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={'```svg\n<svg'} renderingPhase="streaming" locale="zh-CN" />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('[data-testid="artifact-frame"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).toBeNull();
  });

  it('auto-previews a native full HTML document as inline-viewport, not Canvas', async () => {
    const onOpenArtifactCanvas = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={FULL_HTML_DOCUMENT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-full', messageId: 'message-full' }}
        onOpenArtifactCanvas={onOpenArtifactCanvas}
      />,
    );

    await flushMarkdownEffects();
    expect(onOpenArtifactCanvas).not.toHaveBeenCalled();
    const frame = container.querySelector('[data-testid="artifact-frame"]');
    expect(frame?.getAttribute('data-frame-mode')).toBe('inline-viewport');
    expect(frame?.getAttribute('data-artifact-layout')).toBe('inline');
    expect(container.querySelector('iframe.artifact-iframe')).not.toBeNull();
  });

  it('mounts an explicit viewport artifact as inline-viewport in the transcript', async () => {
    const onOpenArtifactCanvas = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={VIEWPORT_ARTIFACT_FENCE}
        renderingPhase="completed"
        artifactOrigin={{ sessionId: 'session-vh', messageId: 'message-vh' }}
        onOpenArtifactCanvas={onOpenArtifactCanvas}
      />,
    );
    await flushMarkdownEffects();
    const frame = container.querySelector('[data-testid="artifact-frame"]');
    expect(frame?.getAttribute('data-frame-mode')).toBe('inline-viewport');
    expect(frame?.getAttribute('data-artifact-layout')).toBe('inline');
    expect(container.querySelector('iframe.artifact-iframe')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-canvas-launcher"]')).toBeNull();
    expect(onOpenArtifactCanvas).not.toHaveBeenCalled();
  });

  it('streaming mode keeps the explicit code-first preference source-only', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="streaming" artifactCodeFirst />,
    );
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
  });

  it('streams native HTML directly as an Inline Artifact', async () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={'```html\n<!doctype html><html><body><main>START-NATIVE-HTML'}
        renderingPhase="streaming"
      />,
    );
    await flushMarkdownEffects();
    expect(container.querySelector('[data-testid="artifact-stream-live"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-streaming"]')).toBeNull();
    expect(container.querySelector('[data-testid="artifact-frame"]')).not.toBeNull();
  });

  it('byte-stability: artifact-html language label identical in both modes', () => {
    // Capability off: renders code-fence-source with normalized language.
    const off = renderMarkdown(
      <MarkdownView
        text={ARTIFACT_HTML_FENCE}
        renderingPhase="completed"
        artifactInlineEnabled={false}
      />,
    );
    const offLang = off.container.querySelector('[data-testid="code-fence-source"] .md-code-lang');
    const offText = offLang?.textContent ?? '';
    unmountMarkdown(off);

    // Code-first mode: renders artifact-with-source with the same normalized label.
    const on = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    const onLang = on.container.querySelector('.artifact-with-source .md-code-lang');
    const onText = onLang?.textContent ?? '';
    unmountMarkdown(on);

    // Both should normalize to the same language label (evaluate normalizes
    // artifact-html -> html). The invariant is equality across modes.
    expect(onText).toBe(offText);
    expect(offText.length).toBeGreaterThan(0);
  });

  it('in-place toggle (artifactCodeFirst=true): clicking Preview replaces source with ArtifactFrame', () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(500);
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    // Closed: source visible, no artifact frame.
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
    expect(
      container
        .querySelector('.artifact-with-source')
        ?.classList.contains('artifact-with-source--preview'),
    ).toBe(false);
    // Open preview in-place.
    const toggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(toggle?.textContent).toContain('Preview');
    act(() => {
      toggle?.click();
    });
    // Source code block is gone; rendered frame replaces it in place.
    expect(container.querySelector('[data-testid="code-fence-source"]')).toBeNull();
    const wrapper = container.querySelector('.artifact-with-source');
    const artifactFrame = container.querySelector<HTMLElement>('.artifact-frame');
    expect(artifactFrame).not.toBeNull();
    expect(wrapper?.classList.contains('artifact-with-source--preview')).toBe(true);
    // "Show code" lives in the overflow menu of the row below the artifact.
    expect(container.querySelector('[data-testid="artifact-preview-toggle"]')).toBeNull();
    const more = container.querySelector('[data-testid="artifact-more-actions"]');
    expect(wrapper?.querySelector('.artifact-floating-actions')?.contains(more)).toBe(true);
    expect(artifactFrame?.querySelector('.artifact-frame-actions')).toBeNull();
    expect(artifactFrame?.classList.contains('has-artifact-action')).toBe(false);
    openArtifactMoreMenu(container);
    const showCode = artifactMenuItem('artifact-show-code');
    expect(showCode?.textContent).toContain('Show code');
    // Switch back to source.
    act(() => {
      showCode?.click();
    });
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
    expect(container.querySelector('.md-code-collapsible')?.classList.contains('is-expanded')).toBe(
      true,
    );
    expect(
      container
        .querySelector('.artifact-with-source')
        ?.classList.contains('artifact-with-source--preview'),
    ).toBe(false);
    const previewAgain = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(previewAgain?.textContent).toContain('Preview');
    scrollHeight.mockRestore();
  });

  it('default mode: Show code keeps a Preview toggle so the frame can come back', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="completed" />,
    );
    chooseArtifactMenuItem(container, 'artifact-show-code');
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    expect(container.querySelector('.artifact-frame')).toBeNull();
    const preview = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(preview?.textContent).toContain('Preview');
    act(() => {
      preview?.click();
    });
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    expect(container.querySelector('[data-testid="code-fence-source"]')).toBeNull();
  });

  it('streaming Show code still offers Preview to switch back', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={ARTIFACT_HTML_FENCE} renderingPhase="streaming" />,
    );
    await flushMarkdownEffects();
    chooseArtifactMenuItem(container, 'artifact-show-code');
    expect(container.querySelector('.artifact-frame')).toBeNull();
    const preview = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(preview?.textContent).toContain('Preview');
    act(() => {
      preview?.click();
    });
    await flushMarkdownEffects();
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
  });

  it('in-place toggle: static SVG replaces source without mounting an iframe', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={SVG_FENCE} renderingPhase="completed" artifactCodeFirst />,
    );
    expect(container.querySelector('[data-testid="code-fence-source"]')).not.toBeNull();
    const toggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="artifact-preview-toggle"]',
    );
    expect(toggle?.textContent).toContain('Preview SVG');
    act(() => {
      toggle?.click();
    });
    expect(container.querySelector('[data-testid="code-fence-source"]')).toBeNull();
    expect(container.querySelector('.artifact-frame')).not.toBeNull();
    expect(container.querySelector('[data-testid="artifact-static"]')).not.toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('diff fences use old/new file line numbers from hunk headers', () => {
    const diffFence = [
      '```diff',
      '--- a/src/utils.ts',
      '+++ b/src/utils.ts',
      '@@ -1,3 +1,4 @@',
      '-old line',
      '+new line a',
      '+new line b',
      ' keep',
      '```',
    ].join('\n');
    const { container } = renderMarkdown(
      <MarkdownView text={diffFence} renderingPhase="completed" />,
    );
    expect(container.querySelector('.md-code-diff')).not.toBeNull();
    const oldNums = [...container.querySelectorAll('.md-code-line-num-old')].map(
      (el) => el.textContent ?? '',
    );
    const newNums = [...container.querySelectorAll('.md-code-line-num-new')].map(
      (el) => el.textContent ?? '',
    );
    // meta/hunk rows have empty gutters; content rows track real file lines.
    expect(oldNums).toEqual(['', '', '', '1', '', '', '2']);
    expect(newNums).toEqual(['', '', '', '', '1', '2', '3']);
  });

  it('non-diff fences keep sequential line numbers', () => {
    const fence = '```ts\nconst a = 1;\nconst b = 2;\n```';
    const { container } = renderMarkdown(<MarkdownView text={fence} renderingPhase="completed" />);
    const nums = [...container.querySelectorAll('.md-code-line-num')].map(
      (el) => el.textContent ?? '',
    );
    expect(nums).toEqual(['1', '2']);
  });
});

describe('MarkdownView file references', () => {
  beforeAll(async () => {
    await Promise.all([loadKatex(), loadStreamdownMathPlugin()]);
  });

  afterEach(() => {
    cleanupMountedMarkdownRenders();
  });

  it('shows the directory on an absolute .md path chip', () => {
    const fullPath = '/Users/yorickjue/.piwin/workspace/自我介绍.md';
    const { container } = renderMarkdown(
      <MarkdownView
        text={`文件完整路径：${fullPath}`}
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    expect(chip).not.toBeNull();
    expect(chip?.querySelector('.chip-text')?.textContent).toBe(fullPath);
    expect(chip?.querySelector('.chip-dir')?.textContent).toBe(
      '/Users/yorickjue/.piwin/workspace/',
    );
    expect(chip?.querySelector('.chip-file')?.textContent).toBe('自我介绍.md');
    expect(chip?.getAttribute('title')).toBe(fullPath);
    expect(chip?.getAttribute('data-full-path')).toBe(fullPath);
  });

  it('opens the full path when a path chip is clicked', () => {
    const fullPath = '/Users/yorickjue/.piwin/workspace/自我介绍.md';
    const onOpenDocument = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={`文件完整路径：${fullPath}`}
        renderingPhase="completed"
        onOpenDocument={onOpenDocument}
      />,
    );
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    act(() => {
      chip?.click();
    });
    expect(onOpenDocument).toHaveBeenCalledWith({
      title: '自我介绍.md',
      path: fullPath,
    });
  });

  it('keeps the directory on an inline-code absolute path chip', () => {
    const fullPath = '/Users/yorickjue/project/README.md';
    const { container } = renderMarkdown(
      <MarkdownView
        text={`Open \`${fullPath}\` now.`}
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    expect(chip).not.toBeNull();
    expect(chip?.querySelector('.chip-text')?.textContent).toBe(fullPath);
    expect(chip?.getAttribute('data-full-path')).toBe(fullPath);
  });

  it('shows a bare filename chip and a distinct absolute-path chip', () => {
    const absolutePath =
      '/Users/me/proj/docs/design/inkstone-icons/generated-icons.html';
    const { container } = renderMarkdown(
      <MarkdownView
        text={[
          '文件：',
          '`generated-icons.html`',
          '',
          '绝对路径：',
          `\`${absolutePath}\``,
        ].join('\n')}
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    const chips = [...container.querySelectorAll<HTMLElement>('.md-doc-chip')];
    expect(chips).toHaveLength(2);
    expect(chips[0]?.querySelector('.chip-text')?.textContent).toBe(
      'generated-icons.html',
    );
    expect(chips[1]?.querySelector('.chip-text')?.textContent).toBe(absolutePath);
    expect(chips[1]?.getAttribute('data-full-path')).toBe(absolutePath);
  });

  it('uses the link title for a .md document link', () => {
    const fullPath = '/Users/yorickjue/project/notes.md';
    const onOpenDocument = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={`[My Notes](${fullPath})`}
        renderingPhase="completed"
        onOpenDocument={onOpenDocument}
      />,
    );
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    expect(chip).not.toBeNull();
    expect(chip?.querySelector('.chip-text')?.textContent ?? chip?.textContent).toContain(
      'My Notes',
    );
    expect(chip?.getAttribute('data-full-path')).toBe(fullPath);
    act(() => {
      chip?.click();
    });
    expect(onOpenDocument).toHaveBeenCalledWith({ title: 'My Notes', path: fullPath });
  });

  it('turns relative deliverable links into path chips instead of [blocked]', () => {
    const onOpenDocument = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text={[
          '获取结果：',
          '- 压缩包: [cropped-portraits-16.zip](cropped-portraits-16.zip)',
          '- 目录: [cropped-portraits/](cropped-portraits/)',
        ].join('\n')}
        renderingPhase="completed"
        onOpenDocument={onOpenDocument}
      />,
    );
    expect(container.textContent ?? '').not.toContain('[blocked]');
    const chips = [...container.querySelectorAll<HTMLElement>('.md-doc-chip')];
    expect(chips).toHaveLength(1);
    const paths = chips.map((chip) => chip.getAttribute('data-full-path'));
    expect(paths).toContain('cropped-portraits-16.zip');
    expect(paths).not.toContain('cropped-portraits/');
    expect(container.textContent ?? '').toContain('cropped-portraits/');
    act(() => {
      chips
        .find((chip) => chip.getAttribute('data-full-path') === 'cropped-portraits-16.zip')
        ?.click();
    });
    expect(onOpenDocument).toHaveBeenCalledWith({
      title: 'cropped-portraits-16.zip',
      path: 'cropped-portraits-16.zip',
    });
  });

  it('does not hyperlink a directory mention that is not a specific file', () => {
    const onOpenDocument = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text="修复方案写进 `docs/plans/` 或者直接定位到具体文件。"
        renderingPhase="completed"
        onOpenDocument={onOpenDocument}
      />,
    );
    expect(container.querySelector('.md-doc-chip')).toBeNull();
    expect(container.querySelector('a.md-link')).toBeNull();
    expect(container.textContent ?? '').toContain('docs/plans/');
    const inlineCode = container.querySelector('.md-inline-code');
    expect(inlineCode?.textContent).toBe('docs/plans/');
  });

  it('does not hyperlink an absolute directory path in prose', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text="See /Users/me/proj/docs/plans/ for drafts."
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    expect(container.querySelector('.md-doc-chip')).toBeNull();
    expect(container.textContent ?? '').toContain('/Users/me/proj/docs/plans/');
  });

  it('does not chip an extensionless cwd written without a trailing slash', () => {
    const cwd = '/Users/yorickjue/Developer/piwin';
    const { container } = renderMarkdown(
      <MarkdownView
        text={`cwd ${cwd}（与 AGENTS.md 的 bootstrap 路径一致）`}
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    expect(container.querySelector('.md-doc-chip')).toBeNull();
    expect(container.textContent ?? '').toContain(cwd);
  });

  it('does not hyperlink an absolute directory markdown link', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text="[docs/plans/](/Users/me/proj/docs/plans/)"
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    expect(container.querySelector('.md-doc-chip')).toBeNull();
    expect(container.querySelector('a.md-link')).toBeNull();
    expect(container.querySelector('.md-inline-code')?.textContent).toBe('docs/plans/');
  });

  it('does not chip a markdown link whose path has no filename suffix', () => {
    const cwd = '/Users/yorickjue/Developer/piwin';
    const { container } = renderMarkdown(
      <MarkdownView
        text={`[piwin](${cwd})`}
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    expect(container.querySelector('.md-doc-chip')).toBeNull();
    expect(container.textContent ?? '').toContain('piwin');
  });

  it('resolves relative deliverable chips against projectPath', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text="[cropped-portraits-16.zip](cropped-portraits-16.zip)"
        renderingPhase="completed"
        projectPath="/Users/me/proj"
        onOpenDocument={vi.fn()}
      />,
    );
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    expect(chip?.getAttribute('data-full-path')).toBe('/Users/me/proj/cropped-portraits-16.zip');
  });

  it('opens absolute zip links via path chips (file: stripped)', () => {
    const onOpenDocument = vi.fn();
    const { container } = renderMarkdown(
      <MarkdownView
        text="[包](file:///Users/me/out.zip)"
        renderingPhase="completed"
        onOpenDocument={onOpenDocument}
      />,
    );
    expect(container.textContent ?? '').not.toContain('[blocked]');
    const chip = container.querySelector<HTMLElement>('.md-doc-chip');
    expect(chip?.getAttribute('data-full-path')).toBe('/Users/me/out.zip');
    act(() => {
      chip?.click();
    });
    expect(onOpenDocument).toHaveBeenCalledWith({ title: '包', path: '/Users/me/out.zip' });
  });

  it('renders bash command line code blocks with shell formatting', () => {
    const bashText = '```bash\npnpm run dev\n```';
    const { container } = renderMarkdown(
      <MarkdownView text={bashText} renderingPhase="completed" />,
    );
    const codeBlock = container.querySelector('[data-is-shell="true"]');
    expect(codeBlock).not.toBeNull();
    const shellIcon = container.querySelector('.md-code-shell-icon');
    expect(shellIcon).not.toBeNull();
    expect(shellIcon?.textContent).toBe('$');
  });

  it('renders markdown tables with proper structure and text-align styles', () => {
    const tableText = `
| Header 1 | Header 2 |
| :--- | ---: |
| Left cell | Right cell |
`;
    const { container } = renderMarkdown(
      <MarkdownView text={tableText} renderingPhase="completed" />,
    );
    const table = container.querySelector('[data-testid="md-table"]');
    expect(table).not.toBeNull();
    const headers = container.querySelectorAll('.md-table th');
    expect(headers.length).toBe(2);
    expect((headers[0] as HTMLElement).style.textAlign).toBe('left');
    expect((headers[1] as HTMLElement).style.textAlign).toBe('right');
  });

  it('renders Streamdown streaming caret without adding a second cursor node', () => {
    const { container } = renderMarkdown(
      <MarkdownView text="Hello streaming token" renderingPhase="streaming" />,
    );
    const p = container.querySelector('p.md-p');
    expect(p).not.toBeNull();
    expect(container.querySelector('.markdown')?.classList.contains('has-stream-caret')).toBe(true);
    expect(container.querySelector('.markdown')?.getAttribute('style') ?? '').not.toContain(
      '--streamdown-caret',
    );
    expect(container.querySelector('[data-sd-animate]')).toBeNull();
    expect(container.querySelector('.markdown > .streaming-cursor-pulse')).toBeNull();
  });

  it('does not render a caret for empty or non-owner streaming content', () => {
    const empty = renderMarkdown(<MarkdownView text="" renderingPhase="streaming" />);
    expect(empty.container.querySelector('.markdown')?.classList.contains('has-stream-caret')).toBe(
      false,
    );
    unmountMarkdown(empty);

    const notOwner = renderMarkdown(
      <MarkdownView
        text="This is not the live text owner"
        renderingPhase="streaming"
        showStreamingCaret={false}
      />,
    );
    expect(
      notOwner.container.querySelector('.markdown')?.classList.contains('has-stream-caret'),
    ).toBe(false);
    unmountMarkdown(notOwner);
  });

  it('keeps the live caret attached to text instead of a trailing blank line', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={'紧密衔接\n\n'} renderingPhase="streaming" />,
    );
    const markdown = container.querySelector('.markdown');
    expect(markdown?.classList.contains('has-stream-caret')).toBe(true);
    expect(markdown?.textContent).toBe('紧密衔接');
  });

  it('highlights a closed code fence even while the message is still streaming', () => {
    const closed = '```ts\nconst answer = 42;\n```';
    const streamingClosed = renderMarkdown(
      <MarkdownView text={closed} renderingPhase="streaming" />,
    );
    expect(
      streamingClosed.container
        .querySelector('.md-code-content')
        ?.getAttribute('data-syntax-highlight'),
    ).toBe('enabled');
    unmountMarkdown(streamingClosed);

    const open = renderMarkdown(
      <MarkdownView text={'```ts\nconst answer = 42;\n'} renderingPhase="streaming" />,
    );
    expect(
      open.container.querySelector('.md-code-content')?.getAttribute('data-syntax-highlight'),
    ).toBe('deferred');
    unmountMarkdown(open);

    const completed = renderMarkdown(<MarkdownView text={closed} renderingPhase="completed" />);
    expect(
      completed.container.querySelector('.md-code-content')?.getAttribute('data-syntax-highlight'),
    ).toBe('enabled');
  });

  it('does not treat env vars or prices as KaTeX', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text="Set $HOME and $PATH. 价格是 $100，折扣后 $50。"
        renderingPhase="completed"
      />,
    );
    const markdown = container.querySelector('.markdown');
    expect(markdown?.querySelector('.katex')).toBeNull();
    expect(markdown?.textContent).toContain('$HOME');
    expect(markdown?.textContent).toContain('$PATH');
    expect(markdown?.textContent).toContain('$100');
    expect(markdown?.textContent).toContain('$50');
  });

  it('still renders display math with $$ delimiters', async () => {
    const { container } = renderMarkdown(
      <MarkdownView text={'公式 $$E=mc^2$$ 结束'} renderingPhase="completed" />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('.katex')).not.toBeNull();
    expect(container.querySelector('annotation')?.textContent).toContain('E=mc^2');
  });

  it('renders single-dollar, \\(...\\), and \\[...\\] math while preserving prose prices', async () => {
    const sample = [
      '总人数为 $5 + 4 + 1 = 10$ 人。',
      '当 $0<x<1$ 时，行内 \\(a^2 + b^2 = c^2\\) 成立。',
      '\\[\nP = \\frac{20}{120} = \\frac{1}{6}\n\\]',
      '答案：$\\dfrac{1}{6}$',
      '价格是 $100，折扣后 $50。',
    ].join('\n\n');

    const { container } = renderMarkdown(
      <MarkdownView text={sample} renderingPhase="completed" />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const annotations = [...container.querySelectorAll('annotation')].map((el) =>
      (el.textContent ?? '').trim(),
    );
    expect(annotations).toContain('5 + 4 + 1 = 10');
    expect(annotations).toContain('0<x<1');
    expect(annotations).toContain('a^2 + b^2 = c^2');
    expect(annotations).toContain('P = \\frac{20}{120} = \\frac{1}{6}');
    expect(annotations).toContain('\\dfrac{1}{6}');
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(container.textContent).toContain('$100');
    expect(container.textContent).toContain('$50');
  });

  it('shows HTML tag mentions as text instead of creating DOM nodes', () => {
    const { container } = renderMarkdown(
      <MarkdownView text="Use the <div> element and </div> to wrap." renderingPhase="completed" />,
    );
    const markdown = container.querySelector('.markdown');
    expect(markdown?.querySelector('div')).toBeNull();
    expect(markdown?.textContent).toContain('<div>');
    expect(markdown?.textContent).toContain('</div>');
  });

  it('keeps source-file inline code as code, not path chips', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text="Edit `main.ts` and `.tsx`, not `.svg`."
        renderingPhase="completed"
        onOpenDocument={vi.fn()}
      />,
    );
    const chips = [...container.querySelectorAll('.md-doc-chip')].map((el) =>
      el.getAttribute('data-full-path'),
    );
    expect(chips).toEqual(['.svg']);
    expect(container.querySelector('.md-inline-code')?.textContent).toBe('main.ts');
  });

  it('renders GFM task lists, strikethrough, callouts, and no raw HTML nodes', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={[
          '- [x] shipped',
          '- [ ] pending',
          '',
          '~~old wording~~',
          '',
          '> [!TIP]',
          '> Prefer the reusable renderer.',
          '',
          '<script data-untrusted="true">alert(1)</script>',
        ].join('\n')}
        renderingPhase="completed"
      />,
    );
    expect(container.querySelectorAll('.md-task-checkbox')).toHaveLength(2);
    expect(container.querySelector('.md-task-checkbox:checked')).not.toBeNull();
    expect(container.querySelector('.md-del')?.textContent).toBe('old wording');
    expect(container.querySelector('[data-testid="callout-tip"]')).not.toBeNull();
    expect(container.querySelector('script[data-untrusted="true"]')).toBeNull();
  });
});

describe('MarkdownView local media images', () => {
  afterEach(() => {
    cleanupMountedMarkdownRenders();
  });

  it('does not render host filesystem image paths', () => {
    const { container } = renderMarkdown(
      <MarkdownView
        text={'这是生成的结果：\n\n![cat](/Users/me/.piwin/media/session/a.jpg)'}
        renderingPhase="completed"
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('这是生成的结果');
  });

  it('still renders remote images', () => {
    const { container } = renderMarkdown(
      <MarkdownView text={'![cat](https://example.com/cat.jpg)'} renderingPhase="completed" />,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.com/cat.jpg');
  });
});
