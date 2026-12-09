import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { ARTIFACT_VIZ_ICONS, ARTIFACT_VIZ_KINDS } from '@piwin/contracts';
import { buildHtmlArtifactSrcdoc } from '../../srcdoc.js';
import { configureArtifactKitDelivery, usesArtifactKit } from '../index.js';
import {
  ARTIFACT_VIZ_ICON_NAMES,
  ARTIFACT_VIZ_PATH,
  ARTIFACT_VIZ_VERSION_STRING,
  buildArtifactVizCss,
  buildArtifactVizScript,
  usesArtifactViz,
} from './index.js';

const VIZ = '<figure data-piwin-viz="array"><script type="application/json">{"items":[1,2]}</script></figure>';
const CHART = '<figure data-piwin-chart="bar"><script type="application/json">{"labels":["a"],"series":[{"values":[1]}]}</script></figure>';

describe('artifact viz kit', () => {
  afterEach(() => configureArtifactKitDelivery({ kind: 'inline' }));

  it('detects viz figures, and they count as kit usage', () => {
    expect(usesArtifactViz(VIZ)).toBe(true);
    expect(usesArtifactKit(VIZ)).toBe(true);
    expect(usesArtifactViz(CHART)).toBe(false);
    expect(usesArtifactViz('<p>data-piwin-vizier</p>')).toBe(false);
  });

  it('implements every kind and icon the contract names', () => {
    const script = buildArtifactVizScript();
    const drawn = [...script.matchAll(/\bVIZ\.(\w+) = function/g)].map((match) => match[1]).sort();
    expect(drawn).toEqual([...ARTIFACT_VIZ_KINDS].sort());
    expect([...ARTIFACT_VIZ_ICON_NAMES]).toEqual([...ARTIFACT_VIZ_ICONS]);
  });

  it('stays inside the size budget and has no eval, fetch or parent access', () => {
    const script = buildArtifactVizScript();
    expect(new TextEncoder().encode(script).length).toBeLessThanOrEqual(32 * 1024);
    expect(script).not.toMatch(/\beval\s*\(|new Function|fetch\s*\(|XMLHttpRequest|\bparent\b|\btop\./);
  });

  it('takes every color from theme tokens', () => {
    const css = buildArtifactVizCss();
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
    // Percentage-based & grid-track viz roots must span full stage width inside flex column stage
    expect(css).toContain('.pv-stage > .pv-scale, .pv-stage > .pv-bits, .pv-stage > .pv-hdr, .pv-stage > .pv-layers { width: 100%;');
  });

  it('keeps the served viz.js identical to the source (run scripts/emit-kit.ts)', () => {
    const served = readFileSync(new URL('../../../kit/v1/viz.js', import.meta.url), 'utf8');
    expect(served).toBe(buildArtifactVizScript());
    expect(ARTIFACT_VIZ_PATH).toBe(`/lib/v1/viz-${ARTIFACT_VIZ_VERSION_STRING}.js`);
  });

  it('injects the viz script only into documents that use it', () => {
    const withViz = buildHtmlArtifactSrcdoc({ source: VIZ, channelId: 'c' }).srcdoc;
    expect(withViz).toContain('piwin artifact viz');
    expect(withViz).toContain('.pv-stage');
    const chartOnly = buildHtmlArtifactSrcdoc({ source: CHART, channelId: 'c' }).srcdoc;
    expect(chartOnly).toContain('piwin artifact kit');
    expect(chartOnly).not.toContain('piwin artifact viz');
    expect(chartOnly).not.toContain('.pv-stage');
  });

  it('loads viz.js from the artifact scheme on the desktop path', () => {
    configureArtifactKitDelivery({ kind: 'scheme', origin: 'piwin-artifact://localhost' });
    const { srcdoc, csp } = buildHtmlArtifactSrcdoc({ source: VIZ, channelId: 'c' });
    expect(srcdoc).toContain(`<script data-piwin-artifact-kit src="piwin-artifact://localhost${ARTIFACT_VIZ_PATH}"></script>`);
    expect(csp).toContain('piwin-artifact://localhost/lib/v1/');
  });

  it('normalizes quoted keys, inverted array pointers, nested step state, and shorthand seq specs', () => {
    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const attrs: Record<string, string> = {};
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        innerHTML: '',
        offsetHeight: 0,
        style: {},
        children,
        parentNode: null,
        nextSibling: null,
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
        getAttribute(k: string) { return attrs[k] ?? null; },
        addEventListener() {},
        querySelector(sel: string) {
          if (sel === '.pv-note') return (el._note ??= { textContent: '' });
          if (sel === '.pv-count') return (el._count ??= { textContent: '' });
          if (sel === '[data-pv="play"]') return (el._play ??= { innerHTML: '', setAttribute() {} });
          return null;
        },
      };
      return el;
    };

    const arrFig = makeEl('figure');
    (arrFig.setAttribute as (k: string, v: string) => void)('data-piwin-viz', 'array');
    const arrSpec = {
      items: ['a', 'b', 'c'],
      marks: { '"0"': 'danger', '"1"': 'accent' },
      pointers: { L: 0, R: 2 },
    };
    arrFig.querySelector = (sel: string) =>
      sel.includes('script') ? { textContent: JSON.stringify(arrSpec) } : null;

    const seqFig = makeEl('figure');
    (seqFig.setAttribute as (k: string, v: string) => void)('data-piwin-viz', 'seq');
    const seqSpec = {
      actors: ['SPA', 'Auth'],
      steps: [
        { from: 0, to: 0, label: 'PKCE', caption: 'Generate verifier' },
        { from: 0, to: 1, label: 'Authorize', state: { upto: 2 }, caption: 'Redirect' },
      ],
    };
    seqFig.querySelector = (sel: string) =>
      sel.includes('script') ? { textContent: JSON.stringify(seqSpec) } : null;

    const sandbox = {
      window: {} as Record<string, unknown>,
      document: {
        readyState: 'complete',
        documentElement: makeEl('html'),
        createElement: makeEl,
        querySelectorAll: () => [arrFig, seqFig],
      },
    };
    runInNewContext(buildArtifactVizScript(), sandbox);

    const arrStage = (arrFig.children as Record<string, unknown>[])[0]!;
    expect(String(arrStage.innerHTML)).toContain('data-t="risk"');
    expect(String(arrStage.innerHTML)).toContain('data-t="accent"');
    expect(String(arrStage.innerHTML)).toContain('<span class="pv-ptr">L</span>');
    expect(String(arrStage.innerHTML)).toContain('<span class="pv-ptr">R</span>');

    const seqStage = (seqFig.children as Record<string, unknown>[])[0]!;
    const seqBar = (seqFig.children as Record<string, unknown>[])[1]!;
    expect(String(seqStage.innerHTML)).toContain('>SPA<');
    expect(String(seqStage.innerHTML)).toContain('>Auth<');
    expect(String(seqStage.innerHTML)).toContain('PKCE');
    expect(String(seqStage.innerHTML)).toContain('Authorize');
    expect(String(seqStage.innerHTML)).toContain('<path class="pv-edge"');
    expect((seqBar._note as { textContent: string }).textContent).toBe('Redirect');
  });
});
