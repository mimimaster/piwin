import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { ARTIFACT_INTERACT_KINDS } from '@piwin/contracts';
import { buildHtmlArtifactSrcdoc } from '../../srcdoc.js';
import { configureArtifactKitDelivery, usesArtifactKit } from '../index.js';
import {
  ARTIFACT_INTERACT_PATH,
  ARTIFACT_INTERACT_VERSION_STRING,
  buildArtifactInteractCss,
  buildArtifactInteractScript,
  usesArtifactInteract,
} from './index.js';

const LAB =
  '<figure data-piwin-lab><script type="application/json">{"sliders":[{"id":"a","min":0,"max":10,"value":2}],"kpis":[{"label":"x","value":"a*2"}]}</script></figure>';
const QUIZ =
  '<figure data-piwin-quiz><script type="application/json">{"question":"1+1?","options":[{"label":"2","correct":true}]}</script></figure>';
const XRAY =
  '<figure data-piwin-xray><script type="application/json">{"tokens":["a","b"],"links":[[0,1,0.8]]}</script></figure>';
const CHART =
  '<figure data-piwin-chart="bar"><script type="application/json">{"labels":["a"],"series":[{"values":[1]}]}</script></figure>';
const VIZ =
  '<figure data-piwin-viz="array"><script type="application/json">{"items":[1,2]}</script></figure>';

describe('artifact interact kit', () => {
  afterEach(() => configureArtifactKitDelivery({ kind: 'inline' }));

  it('detects lab, quiz, and xray figures, and counts them as kit usage', () => {
    for (const sample of [LAB, QUIZ, XRAY]) {
      expect(usesArtifactInteract(sample)).toBe(true);
      expect(usesArtifactKit(sample)).toBe(true);
    }
    expect(usesArtifactInteract(CHART)).toBe(false);
    expect(usesArtifactInteract(VIZ)).toBe(false);
    expect(usesArtifactInteract('<p>data-piwin-label</p>')).toBe(false);
  });

  it('implements every kind the contract names', () => {
    const script = buildArtifactInteractScript();
    const drawn = [...script.matchAll(/\bINTERACT\.(\w+) = function/g)].map((match) => match[1]).sort();
    expect(drawn).toEqual([...ARTIFACT_INTERACT_KINDS].sort());
  });

  it('stays inside the 32 KB size budget and has no eval, fetch, or parent access', () => {
    const script = buildArtifactInteractScript();
    expect(new TextEncoder().encode(script).length).toBeLessThanOrEqual(32 * 1024);
    expect(script).not.toMatch(/\beval\s*\(|new Function|fetch\s*\(|XMLHttpRequest|\bparent\b|\btop\./);
  });

  it('takes every color from theme tokens', () => {
    const css = buildArtifactInteractCss();
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });

  it('keeps the served interact.js identical to the source (run scripts/emit-kit.ts)', () => {
    const served = readFileSync(new URL('../../../kit/v1/interact.js', import.meta.url), 'utf8');
    expect(served).toBe(buildArtifactInteractScript());
    expect(ARTIFACT_INTERACT_PATH).toBe(`/lib/v1/interact-${ARTIFACT_INTERACT_VERSION_STRING}.js`);
  });

  it('injects the interact script only into documents that use it', () => {
    const withLab = buildHtmlArtifactSrcdoc({ source: LAB, channelId: 'c' }).srcdoc;
    expect(withLab).toContain('piwin artifact interact');
    expect(withLab).toContain('.pi-stage');
    expect(withLab).not.toContain('piwin artifact viz');

    const chartOnly = buildHtmlArtifactSrcdoc({ source: CHART, channelId: 'c' }).srcdoc;
    expect(chartOnly).toContain('piwin artifact kit');
    expect(chartOnly).not.toContain('piwin artifact interact');
    expect(chartOnly).not.toContain('.pi-stage');

    const vizOnly = buildHtmlArtifactSrcdoc({ source: VIZ, channelId: 'c' }).srcdoc;
    expect(vizOnly).toContain('piwin artifact viz');
    expect(vizOnly).not.toContain('piwin artifact interact');
  });

  it('loads interact.js from the artifact scheme on the desktop path', () => {
    configureArtifactKitDelivery({ kind: 'scheme', origin: 'piwin-artifact://localhost' });
    const { srcdoc, csp } = buildHtmlArtifactSrcdoc({ source: QUIZ, channelId: 'c' });
    expect(srcdoc).toContain(
      `<script data-piwin-artifact-kit src="piwin-artifact://localhost${ARTIFACT_INTERACT_PATH}"></script>`,
    );
    expect(csp).toContain('piwin-artifact://localhost/lib/v1/');
  });

  it('uses symmetric top-KPI lab layout and evaluates alphabetically sorted compute formulas in dependency order', () => {
    const css = buildArtifactInteractCss();
    expect(css).toContain(':where(.pi-lab-side) { display: contents; }');
    expect(css).toContain('grid-column: 1 / -1; order: 1;');

    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const attrs: Record<string, string> = {};
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        innerHTML: '',
        children,
        parentNode: null,
        appendChild(c: Record<string, unknown>) {
          c.parentNode = el;
          children.push(c);
          return c;
        },
        insertBefore(c: Record<string, unknown>) {
          c.parentNode = el;
          children.push(c);
          return c;
        },
        setAttribute(k: string, v: string) { attrs[k] = v; },
        hasAttribute(k: string) { return k in attrs; },
        addEventListener() {},
        querySelector() { return null; },
      };
      return el;
    };

    const spec = {
      sliders: [{ id: 'a', label: 'A', min: 1, max: 10, value: 4 }],
      // Alphabetically sorted so `pct` precedes `total` (mirrors Protobuf Struct serialization)
      compute: {
        part: 'a * 2',
        pct: 'part / total * 100',
        total: 'part + 2',
      },
      kpis: [{ label: 'Share', value: 'pct', unit: '%', digits: 1, tone: 'success' }],
      view: { kind: 'bars', items: [{ label: 'Share', value: 'pct', max: 100, unit: '%', digits: 1 }] },
    };
    const fig = makeEl('figure');
    (fig.setAttribute as (k: string, v: string) => void)('data-piwin-lab', '');
    fig.querySelector = (sel: string) =>
      sel.includes('script') ? { textContent: JSON.stringify(spec) } : null;

    const sandbox = {
      window: {} as Record<string, unknown>,
      document: {
        readyState: 'complete',
        documentElement: makeEl('html'),
        createElement: makeEl,
        querySelectorAll: () => [fig],
      },
    };
    runInNewContext(buildArtifactInteractScript(), sandbox);

    const stage = (fig.children as Record<string, unknown>[])[0]!;
    const grid = (stage.children as Record<string, unknown>[])[0]!;
    const viewEl = (grid.children as Record<string, unknown>[])[0]!;
    const sideEl = (grid.children as Record<string, unknown>[])[1]!;
    const kpiEl = (sideEl.children as Record<string, unknown>[])[0]!;
    // part = 8, total = 10 -> pct = 80.0% (would be 0.0% without topological sort)
    expect(String(kpiEl.innerHTML)).toContain('80.0%');
    expect(String(kpiEl.innerHTML)).toContain('data-t="ok"');
    expect(String(viewEl.innerHTML)).toContain('80.0%');
  });

  it('formats fenced quiz code blocks cleanly, avoids blur smears, and unlocks hints on direct click', () => {
    const css = buildArtifactInteractCss();
    expect(css).not.toContain('filter: blur');
    expect(css).toContain(':nth-child(4):last-child');

    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const attrs: Record<string, string> = {};
      const listeners: Record<string, (() => void)[]> = {};
      const classes = new Set<string>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        get className() { return [...classes].join(' '); },
        set className(v: string) { classes.clear(); for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c); },
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
          contains: (c: string) => classes.has(c),
        },
        textContent: '',
        innerHTML: '',
        children,
        parentNode: null,
        appendChild(c: Record<string, unknown>) { c.parentNode = el; children.push(c); return c; },
        insertBefore(c: Record<string, unknown>) { c.parentNode = el; children.push(c); return c; },
        setAttribute(k: string, v: string) { attrs[k] = v; },
        hasAttribute(k: string) { return k in attrs; },
        addEventListener(ev: string, fn: () => void) { (listeners[ev] ??= []).push(fn); },
        click() { for (const fn of listeners.click ?? []) fn(); },
        querySelector() { return null; },
      };
      return el;
    };

    const spec = {
      question: "输出顺序是？ ```js requestAnimationFrame(() => { console.log('a'); console.log('b'); }); console.log('c'); ```",
      options: [
        { key: 'A', label: 'c -> a -> b', correct: true, feedback: 'ok' },
        { key: 'B', label: 'a -> b -> c', correct: false, feedback: 'no' },
      ],
      hints: ['提示一内容', '提示二内容'],
    };
    const fig = makeEl('figure');
    (fig.setAttribute as (k: string, v: string) => void)('data-piwin-quiz', '');
    fig.querySelector = (sel: string) => (sel.includes('script') ? { textContent: JSON.stringify(spec) } : null);

    runInNewContext(buildArtifactInteractScript(), {
      window: {},
      document: { readyState: 'complete', documentElement: makeEl('html'), createElement: makeEl, querySelectorAll: () => [fig] },
    });

    const stage = (fig.children as Record<string, unknown>[])[0]!;
    const qWrap = (stage.children as Record<string, unknown>[])[0]!;
    expect(String(qWrap.innerHTML)).toContain('<pre class="pi-quiz-code">');
    expect(String(qWrap.innerHTML)).toContain('<span class="pi-code-lang">js</span>');
    expect(String(qWrap.innerHTML)).toContain('<i class="pi-hl-s">&#39;a&#39;</i>');
    expect(String(qWrap.innerHTML)).not.toContain('```');

    const ladder = (stage.children as Record<string, unknown>[])[3]!;
    const head = (ladder.children as Record<string, unknown>[])[0]!;
    const revBtn = (head.children as Record<string, unknown>[])[1]!;
    const hint1 = (ladder.children as Record<string, unknown>[])[1]!;
    expect(revBtn.textContent).toBe('揭晓下一层提示 (0/2)');
    expect((hint1.classList as { contains: (c: string) => boolean }).contains('is-locked')).toBe(true);
    (hint1.click as () => void)();
    expect((hint1.classList as { contains: (c: string) => boolean }).contains('is-locked')).toBe(false);
    expect(revBtn.textContent).toBe('揭晓下一层提示 (1/2)');
  });

  it('renders xray with natural-width canvas, non-stretched SVG arcs, staggered label tiers, and clickable peer chips', () => {
    const css = buildArtifactInteractCss();
    expect(css).toContain(':where(.pi-xray-canvas)');
    expect(css).toContain('flex: 1 0 auto; white-space: nowrap;');

    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const attrs: Record<string, string> = {};
      const listeners: Record<string, ((ev: unknown) => void)[]> = {};
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        innerHTML: '',
        clientWidth: 640,
        scrollWidth: 640,
        children,
        parentNode: null,
        appendChild(c: Record<string, unknown>) { c.parentNode = el; children.push(c); return c; },
        insertBefore(c: Record<string, unknown>) { c.parentNode = el; children.push(c); return c; },
        setAttribute(k: string, v: string) { attrs[k] = v; },
        hasAttribute(k: string) { return k in attrs; },
        addEventListener(ev: string, fn: (e: unknown) => void) { (listeners[ev] ??= []).push(fn); },
        emit(ev: string, payload: unknown) { for (const fn of listeners[ev] ?? []) fn(payload); },
        querySelector() { return null; },
        querySelectorAll() { return []; },
      };
      return el;
    };

    const spec = {
      tokens: ['(?<host>[a-z0-9.-]+)', '(?::', '(?<port>\\d+)', ')?'],
      links: [
        [2, 0, 0.8, '限定主机端口'],
        [2, 1, 0.95, '依赖冒号前缀'],
        [2, 3, 0.9, '整组可省略'],
      ],
      selected: 2,
      note: '点击任意片段查看关联',
    };
    const fig = makeEl('figure');
    (fig.setAttribute as (k: string, v: string) => void)('data-piwin-xray', '');
    fig.querySelector = (sel: string) => (sel.includes('script') ? { textContent: JSON.stringify(spec) } : null);

    runInNewContext(buildArtifactInteractScript(), {
      window: {},
      document: { readyState: 'complete', documentElement: makeEl('html'), createElement: makeEl, querySelectorAll: () => [fig] },
    });

    const stage = (fig.children as Record<string, unknown>[])[0]!;
    const board = (stage.children as Record<string, unknown>[])[0]!;
    const canvas = (board.children as Record<string, unknown>[])[0]!;
    const arcsHost = (canvas.children as Record<string, unknown>[])[0]!;
    const descEl = (stage.children as Record<string, unknown>[])[1]!;

    const svgHtml = String(arcsHost.innerHTML);
    expect(svgHtml).toContain('class="pi-svg pi-xray-svg"');
    expect(svgHtml).not.toContain('preserveAspectRatio="none"');
    expect(svgHtml).toContain('限定主机端口');
    expect(svgHtml).toContain('依赖冒号前缀');
    // Overlapping adjacent labels must be staggered onto distinct vertical y levels
    const ys = [...svgHtml.matchAll(/class="pi-arc-lbl"[^>]*y="([^"]+)"/g)].map((m) => Number(m[1]));
    expect(new Set(ys).size).toBeGreaterThanOrEqual(2);

    // All three linked peers appear as clickable jump chips, and clicking chip 0 refocuses to token 0
    expect(String(descEl.innerHTML)).toContain('data-pi-jump="0"');
    expect(String(descEl.innerHTML)).toContain('data-pi-jump="1"');
    expect(String(descEl.innerHTML)).toContain('data-pi-jump="3"');
    (descEl.emit as (ev: string, p: unknown) => void)('click', {
      target: { closest: () => ({ getAttribute: () => '0' }) },
    });
    expect(String(descEl.innerHTML)).toContain('(?&lt;host&gt;[a-z0-9.-]+)');
  });
});
