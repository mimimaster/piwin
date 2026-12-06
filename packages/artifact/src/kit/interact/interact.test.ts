import { readFileSync } from 'node:fs';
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
});
