// @vitest-environment happy-dom
import { describe, expect, it, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PiwinUiProvider } from '@piwin/ui-kit';
import { PIWIN_APPEARANCE_DARK } from '../theme/appearance-tokens';
import { EnhancedMarkdownView } from './EnhancedMarkdownView';
import { loadStreamdownMathPlugin } from './streamdown-math-plugin.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('EnhancedMarkdownView', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  function renderView(text: string) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <EnhancedMarkdownView text={text} />
        </PiwinUiProvider>,
      );
    });
    return container;
  }

  afterEach(() => {
    if (root && container) {
      act(() => {
        root?.unmount();
      });
      container.remove();
    }
    root = undefined;
    container = undefined;
  });

  it('renders diff action badges like [MODIFY], [NEW], [DELETE]', () => {
    const md = `
# Implementation Plan

[MODIFY] TS run-activity-types.ts
[NEW] TS run-activity-icon.ts
[DELETE] TS run-activity-old.ts
`;
    const elem = renderView(md);
    expect(elem.querySelector('.badge-modify')).not.toBeNull();
    expect(elem.querySelector('.badge-new')).not.toBeNull();
    expect(elem.querySelector('.badge-delete')).not.toBeNull();
    expect(elem.textContent).toContain('run-activity-types.ts');
  });

  it('renders section headings with scopes', () => {
    const md = `## Desktop App (apps/desktop)`;
    const elem = renderView(md);
    expect(elem.querySelector('.heading-scope')).not.toBeNull();
    expect(elem.querySelector('.heading-scope')?.textContent).toBe('(apps/desktop)');
  });

  it('renders bullet lists and inline code chips', () => {
    const md = `- Extend \`RunActivityInput\` with optional \`actionCategory\``;
    const elem = renderView(md);
    expect(elem.querySelector('.enhanced-list-item')).not.toBeNull();
    expect(elem.querySelector('ul.enhanced-list > li.enhanced-list-item')).not.toBeNull();
    expect(elem.querySelector('.enhanced-inline-code')).not.toBeNull();
    expect(elem.querySelector('.enhanced-inline-code')?.textContent).toBe('RunActivityInput');
  });

  it('renders details and summary accordion blocks', () => {
    const md = `<details>\n<summary>Click to see details</summary>\nDetailed evidence content\n</details>`;
    const elem = renderView(md);
    expect(elem.querySelector('.enhanced-details')).not.toBeNull();
    expect(elem.querySelector('.enhanced-summary')?.textContent).toBe('Click to see details');
  });

  it('keeps a hard-wrapped document intact when it merely mentions <details>', () => {
    // The mention used to switch the whole document to a line-based renderer
    // that printed every source line as its own paragraph.
    const md = [
      '- View chrome is removed via `CHROME_SELECTOR`; a new control inside a',
      '  wrapper needs a `button` or an entry there.',
      '',
      'A triple-click ends at offset 0 of the next block; `<details>` copies',
      'its inner blocks and nothing else.',
    ].join('\n');
    const elem = renderView(md);
    expect(elem.querySelector('.enhanced-details')).toBeNull();
    expect(elem.querySelectorAll('li.enhanced-list-item')).toHaveLength(1);
    expect(elem.querySelector('li.enhanced-list-item')?.textContent).toContain('wrapper needs a');
    expect(elem.querySelectorAll('p.enhanced-paragraph')).toHaveLength(1);
    expect(elem.querySelector('p.enhanced-paragraph')?.textContent).toContain('its inner blocks');
  });

  it('renders Markdown inside a disclosure and around it with one renderer', () => {
    const md = 'Before **bold**\n\n<details>\n<summary>More</summary>\n\n1. one\n2. two\n</details>\n\n## After';
    const elem = renderView(md);
    expect(elem.querySelector('.enhanced-strong')?.textContent).toBe('bold');
    expect(elem.querySelector('.enhanced-details ol.enhanced-ordered-list')).not.toBeNull();
    expect(elem.querySelector('h2.enhanced-heading')?.textContent).toBe('After');
  });

  it('renders a [MODIFY] heading as a change row and a GitHub alert as a callout', () => {
    const elem = renderView('### [MODIFY] src/app.tsx\n\n> [!WARNING]\n> Check the migration first.');
    expect(elem.querySelector('.enhanced-heading-diff .badge-modify')).not.toBeNull();
    expect(elem.querySelector('.enhanced-heading-diff')?.textContent).toContain('app.tsx');
    expect(elem.querySelector('.enhanced-callout.callout-warning .callout-title')?.textContent).toBe('WARNING');
    expect(elem.querySelector('.callout-content')?.textContent).toContain('Check the migration first.');
    expect(elem.querySelector('.callout-content')?.textContent).not.toContain('[!WARNING]');
  });

  it('renders task checkboxes for - [x] and - [ ]', () => {
    const md = `- [x] Task 1 completed\n- [ ] Task 2 pending`;
    const elem = renderView(md);
    const checkboxes = elem.querySelectorAll<HTMLInputElement>('.enhanced-checkbox');
    expect(checkboxes.length).toBe(2);
    expect(checkboxes[0]?.checked).toBe(true);
    expect(checkboxes[1]?.checked).toBe(false);
  });

  it('keeps ordinary Markdown on the Streamdown review surface', () => {
    const elem = renderView('A **reviewable** paragraph with _important_ ~~old~~ text.');
    expect(elem.querySelector('.enhanced-markdown-streamdown')).not.toBeNull();
    expect(elem.querySelector('.enhanced-strong')?.textContent).toBe('reviewable');
    expect(elem.querySelector('.enhanced-em')?.textContent).toBe('important');
    expect(elem.querySelector('del')?.textContent).toBe('old');
  });

  it('renders diff lines in code blocks', () => {
    const md = `\`\`\`diff\n+ added line\n- deleted line\n  context line\n\`\`\``;
    const elem = renderView(md);
    expect(elem.querySelector('.diff-line-add')).not.toBeNull();
    expect(elem.querySelector('.diff-line-delete')).not.toBeNull();
  });

  it('renders line-number gutters in fenced code blocks', () => {
    const md = `\`\`\`ts\nconst a = 1;\nconst b = 2;\n\`\`\``;
    const elem = renderView(md);
    const nums = elem.querySelectorAll('.code-line-num');
    expect(nums.length).toBe(2);
    expect(nums[0]?.textContent).toBe('1');
    expect(nums[1]?.textContent).toBe('2');
  });

  it('parses ordered lists as ordered-list blocks', () => {
    const elem = renderView('1. First\n2. Second\n');
    expect(elem.textContent).toContain('First');
    expect(elem.querySelector('ol.enhanced-ordered-list')).not.toBeNull();
  });

  it('keeps nested list comment buttons off the parent line wrapper', () => {
    const md = `4. Add bounded, Host-owned client commands for Desktop reads:
   - \`project/tree\` ;
   - \`project/read\` ;
   - \`artifact/read\` .
`;
    const elem = renderView(md);
    const parentItem = elem.querySelector('ol.enhanced-list > li.enhanced-list-item');
    expect(parentItem).not.toBeNull();
    const parentWrapper = parentItem?.querySelector(':scope > .enhanced-line-wrapper');
    expect(parentWrapper).not.toBeNull();
    expect(parentWrapper?.querySelectorAll(':scope > .line-comment-btn')).toHaveLength(1);
    expect(parentWrapper?.querySelectorAll('.line-comment-btn')).toHaveLength(1);
    expect(parentItem?.querySelectorAll(':scope > ul.enhanced-list')).toHaveLength(1);
    expect(parentItem?.querySelectorAll('.line-comment-btn')).toHaveLength(4);
  });

  it('parses plain blockquotes', () => {
    const elem = renderView('> quoted evidence\n');
    expect(elem.querySelector('.enhanced-blockquote')).not.toBeNull();
    expect(elem.querySelector('blockquote')?.textContent).toContain('quoted evidence');
  });
  it('repaints a block when a comment arrives after the first render', () => {
    // Streamdown memoizes on its inputs but not on `components`, which is how
    // comments reach the line wrappers; without a remount the block never lit up.
    const elem = renderView('first paragraph');
    const lineId = elem.querySelector('.enhanced-line-wrapper')?.getAttribute('data-line-id');
    expect(lineId).toBeTruthy();
    expect(elem.querySelector('.enhanced-line-wrapper.has-comment')).toBeNull();

    act(() => {
      root?.render(
        <PiwinUiProvider manifest={PIWIN_APPEARANCE_DARK}>
          <EnhancedMarkdownView
            text="first paragraph"
            comments={[
              { id: 'c1', lineId: lineId as string, lineText: 'first paragraph', commentText: 'note' },
            ]}
          />
        </PiwinUiProvider>,
      );
    });

    expect(elem.querySelector('.enhanced-line-wrapper.has-comment')).not.toBeNull();
  });

  it('opts out of the shell-wide user-select: none', () => {
    const article = renderView('hello').querySelector('[data-testid="enhanced-markdown"]');
    expect(article?.hasAttribute('data-selectable')).toBe(true);
  });

  it('renders single-dollar and LaTeX bracket math without shifting line IDs', async () => {
    await loadStreamdownMathPlugin();
    const doc = ['第一行 $5 + 4 + 1 = 10$ 结束', '', '第二段 \\[x = 1\\]', '', '第三段 \\(y = 2\\)'].join(
      '\n',
    );
    const elem = renderView(doc);
    await act(async () => {
      await Promise.resolve();
    });
    const annotations = [...elem.querySelectorAll('annotation')].map((el) =>
      (el.textContent ?? '').trim(),
    );
    expect(annotations).toContain('5 + 4 + 1 = 10');
    expect(annotations).toContain('x = 1');
    expect(annotations).toContain('y = 2');
    const lineIds = [...elem.querySelectorAll('.enhanced-line-wrapper')].map((el) =>
      el.getAttribute('data-line-id'),
    );
    expect(lineIds[2]).toMatch(/^paragraph-5-/);
  });
});
