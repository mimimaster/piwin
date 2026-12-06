// @vitest-environment happy-dom
/**
 * Executes interact.js (ADR 0105) in a DOM, the way the sandbox iframe does,
 * covering concept labs (dots/bars/curve), micro-quizzes + hint ladders,
 * structure X-Ray arcs, safe expression evaluation, XSS escaping, and bridge ask.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildArtifactInteractScript } from '@piwin/artifact';

function mount(body: string): void {
  document.body.innerHTML = body;
  delete (window as unknown as { __piwinInteract?: string }).__piwinInteract;
  window.eval(buildArtifactInteractScript());
}

function figure(attr: string, spec: Record<string, unknown>, caption = 'cap'): string {
  return `<figure ${attr}><script type="application/json">${JSON.stringify(spec)}</script><figcaption>${caption}</figcaption></figure>`;
}

describe('artifact interact runtime', () => {
  afterEach(() => {
    delete (window as unknown as { piwinArtifact?: unknown }).piwinArtifact;
  });

  it('renders a Bayes dots lab, updates on slider input and preset click, and sends interpolated ask', () => {
    const postAction = vi.fn();
    (window as unknown as { piwinArtifact: { postAction: typeof postAction } }).piwinArtifact = {
      postAction,
    };

    mount(
      figure('data-piwin-lab', {
        presets: [
          { label: '罕见病', values: { prev: 1, sens: 99, fpr: 1 } },
          { label: '流感季', values: { prev: 20, sens: 95, fpr: 3 } },
        ],
        sliders: [
          { id: 'prev', label: '患病率', min: 0.5, max: 40, step: 0.5, value: 1, unit: '%', digits: 1 },
          { id: 'sens', label: '灵敏度', min: 70, max: 99.5, step: 0.5, value: 99, unit: '%', digits: 1 },
          { id: 'fpr', label: '假阳性率', min: 0.5, max: 15, step: 0.5, value: 1, unit: '%', digits: 1 },
        ],
        compute: {
          tpRate: 'prev/100 * sens/100',
          fpRate: '(1 - prev/100) * fpr/100',
          post: 'tpRate / (tpRate + fpRate) * 100',
          tpDots: 'max(1, round(400 * tpRate))',
          fpDots: 'round(400 * fpRate)',
        },
        kpis: [{ label: '后验患病概率', value: 'post', unit: '%', digits: 1, tone: 'accent' }],
        view: {
          kind: 'dots',
          total: 400,
          cols: 25,
          segments: [
            { label: '真阳性', count: 'tpDots', tone: 'risk' },
            { label: '假阳性', count: 'fpDots', tone: 'warn' },
          ],
          restLabel: '其他',
        },
        ask: { label: '带着参数追问', prompt: '患病率={prev}%，后验={post}%' },
      }),
    );

    const fig = document.querySelector('figure')!;
    expect(fig.hasAttribute('data-piwin-interact-ready')).toBe(true);
    expect(fig.querySelectorAll('.pi-dot')).toHaveLength(400);
    expect(fig.querySelector('.pi-kpi-num')?.textContent).toBe('50.0%');

    // Click second preset ("流感季")
    (fig.querySelectorAll('.pi-pill')[1] as HTMLButtonElement).click();
    expect(fig.querySelector('.pi-kpi-num')?.textContent).toBe('88.8%');

    // Drag first slider manually
    const prevInput = fig.querySelectorAll('input[type="range"]')[0] as HTMLInputElement;
    prevInput.value = '10';
    prevInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(fig.querySelector('.pi-kpi-num')?.textContent).toBe('77.9%');

    // Click ask chip -> composer/propose-text
    (fig.querySelector('.pi-ask') as HTMLButtonElement).click();
    expect(postAction).toHaveBeenCalledWith('composer/propose-text', {
      text: expect.stringContaining('患病率=10%'),
    });
  });

  it('renders bars and curve labs and evaluates safe math functions without NaN', () => {
    mount(
      figure('data-piwin-lab', {
        sliders: [{ id: 'k', label: '倍数', min: 1, max: 5, step: 1, value: 2 }],
        compute: { zeroDiv: '1 / (k - k)', powVal: 'clamp(sqrt(16) + 2^k, 0, 20)' },
        kpis: [
          { label: 'safeZero', value: 'zeroDiv' },
          { label: 'powVal', value: 'powVal' },
        ],
        view: {
          kind: 'bars',
          items: [
            { label: 'A', value: 'k * 10', max: 100, unit: '%', tone: 'ok' },
            { label: 'B', value: 'powVal', max: 20, tone: 'info' },
          ],
        },
      }),
    );

    const kpis = [...document.querySelectorAll('.pi-kpi-num')].map((n) => n.textContent);
    expect(kpis).toEqual(['0', '8']);
    expect(document.querySelectorAll('.pi-bar-row')).toHaveLength(2);

    mount(
      figure('data-piwin-lab', {
        sliders: [{ id: 'a', label: '振幅', min: 1, max: 3, value: 2 }],
        view: {
          kind: 'curve',
          x: { min: 0, max: 6.28, steps: 32, label: 'x' },
          series: [{ label: 'a·sin(x)', expr: 'a * sin(x)', tone: 'accent' }],
          marks: [{ x: 'pi', label: 'π', tone: 'warn' }],
        },
      }),
    );
    expect(document.querySelector('.pi-curve')?.getAttribute('d')).toContain('M');
    expect(document.querySelector('.pi-mark-lbl')?.textContent).toBe('π');
  });

  it('renders a micro-quiz with misconception feedback and progressive hint ladder', () => {
    const postAction = vi.fn();
    (window as unknown as { piwinArtifact: { postAction: typeof postAction } }).piwinArtifact = {
      postAction,
    };

    mount(
      figure('data-piwin-quiz', {
        question: '半径翻倍后面积变成几倍？',
        options: [
          { key: 'A', label: '2 倍', feedback: '长度变 2 倍，但面积按平方缩放。' },
          { key: 'B', label: '4 倍', correct: true, feedback: '相似比 k=2，面积比 k²=4。' },
        ],
        hints: ['图形整体相似放大了 2 倍', '面积比等于相似比的平方'],
        ask: { label: '按作答继续问', prompt: '我选了 {choice} ({choiceLabel})' },
      }),
    );

    const opts = document.querySelectorAll<HTMLButtonElement>('.pi-quiz-opt');
    const fb = document.querySelector<HTMLElement>('.pi-quiz-fb')!;
    expect(fb.hidden).toBe(true);

    // Pick wrong option A
    opts[0]!.click();
    expect(opts[0]!.classList.contains('is-risk')).toBe(true);
    expect(opts[1]!.classList.contains('is-ok')).toBe(true);
    expect(fb.hidden).toBe(false);
    expect(fb.textContent).toContain('错因定位（选了 A）');
    expect(fb.textContent).toContain('长度变 2 倍');

    // Progressive hints unlock one at a time
    const hints = document.querySelectorAll('.pi-hint');
    const revBtn = document.querySelector<HTMLButtonElement>('.pi-mini')!;
    expect(hints[0]!.classList.contains('is-locked')).toBe(true);
    expect(hints[1]!.classList.contains('is-locked')).toBe(true);
    revBtn.click();
    expect(hints[0]!.classList.contains('is-locked')).toBe(false);
    expect(hints[1]!.classList.contains('is-locked')).toBe(true);
    revBtn.click();
    expect(hints[1]!.classList.contains('is-locked')).toBe(false);
    expect(revBtn.disabled).toBe(true);

    (document.querySelector('.pi-ask') as HTMLButtonElement).click();
    expect(postAction).toHaveBeenCalledWith('composer/propose-text', { text: '我选了 A (2 倍)' });
  });

  it('renders an X-Ray arc inspector, refocuses on token click, and switches views', () => {
    mount(
      figure('data-piwin-xray', {
        views: [
          {
            label: 'too tired',
            tokens: ['The', 'animal', 'crossed', 'street', 'because', 'it', 'was', 'tired'],
            links: [
              [5, 1, 0.78],
              [5, 7, 0.18],
            ],
            selected: 5,
            note: '指代动物',
          },
          {
            label: 'too wide',
            tokens: ['The', 'animal', 'crossed', 'street', 'because', 'it', 'was', 'wide'],
            links: [
              [5, 3, 0.82],
              [5, 7, 0.15],
            ],
            selected: 5,
            note: '指代街道',
          },
        ],
      }),
    );

    expect(document.querySelectorAll('.pi-arc')).toHaveLength(2);
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('animal');
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('78%');

    // Switch to "too wide" view
    (document.querySelectorAll('.pi-pill')[1] as HTMLButtonElement).click();
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('street');
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('82%');

    // Click token 3 ("street") -> incoming arc from "it"
    (document.querySelectorAll('.pi-tok')[3] as HTMLButtonElement).click();
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('←');
    expect(document.querySelector('.pi-xray-desc')?.textContent).toContain('it');
  });

  it('escapes model strings and ignores tones outside the allowlist', () => {
    const evil = '<img src=x onerror="alert(1)">';
    mount(
      figure('data-piwin-quiz', {
        question: evil,
        options: [{ key: evil, label: evil, correct: true, feedback: evil }],
        hints: [evil],
      }),
    );
    expect(document.querySelector('.pi-stage img')).toBeNull();
    expect(document.querySelector('.pi-quiz-q')?.textContent).toBe(evil);

    mount(
      figure('data-piwin-lab', {
        sliders: [{ id: 'x', label: evil, min: 0, max: 10, value: 5 }],
        kpis: [{ label: evil, value: 'x', tone: 'red" onclick="x' }],
      }),
    );
    const kpi = document.querySelector('.pi-kpi')!;
    expect(kpi.hasAttribute('data-t')).toBe(false);
    expect(kpi.hasAttribute('onclick')).toBe(false);
    expect(document.querySelector('.pi-stage img')).toBeNull();
  });
});
