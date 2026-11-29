import { describe, expect, it } from 'vitest';
import { normalizeMathDelimiters } from './markdown-math-delimiters.js';

describe('normalizeMathDelimiters', () => {
  it('converts valid single-dollar inline math to double-dollar inline math', () => {
    expect(normalizeMathDelimiters('总人数为 $5 + 4 + 1 = 10$ 人。')).toBe(
      '总人数为 $$5 + 4 + 1 = 10$$ 人。',
    );
    expect(normalizeMathDelimiters('答案：$\\dfrac{1}{6}$')).toBe('答案：$$\\dfrac{1}{6}$$');
    expect(normalizeMathDelimiters('当$x>0$时，$y = x^2$。')).toBe('当$$x>0$$时，$$y = x^2$$。');
    expect(normalizeMathDelimiters('$a$、$b$和$c$')).toBe('$$a$$、$$b$$和$$c$$');
    expect(normalizeMathDelimiters('**$E = mc^2$** and ($n = 10$)')).toBe(
      '**$$E = mc^2$$** and ($$n = 10$$)',
    );
    expect(normalizeMathDelimiters('|$x$|$y$|')).toBe('|$$x$$|$$y$$|');
  });

  it('supports escaped dollars inside single-dollar math without colliding with $$', () => {
    expect(normalizeMathDelimiters('$\\$5 + \\$3 = \\$8$')).toBe('$$\\$5 + \\$3 = \\$8$$');
    expect(normalizeMathDelimiters('$5 + \\$$')).toBe('$$5 + \\$ $$');
  });

  it('leaves env vars, prices, and currency ranges untouched', () => {
    const prose = [
      'Set $HOME and $PATH. 价格是 $100，折扣后 $50。',
      '价格是$100，折扣后$50。',
      'Range: $10-$20 and ($10/$20)',
      'Use $HOME/$USER or $FOO:$BAR',
      'Cost is $50 only',
      'Cost is \\$50 and \\$60',
      'Space inside: a $ b + c $ d and $b + c $ and $ b + c$',
      'Word adjacent: foo$bar$baz and 100$ + $50',
      '价格在 $100 到 $200 之间',
    ];
    for (const line of prose) {
      expect(normalizeMathDelimiters(line)).toBe(line);
    }
  });

  it('does not let an earlier price swallow a valid math expression on the same line', () => {
    expect(normalizeMathDelimiters('原价$200，公式为 $x = 1$')).toBe('原价$200，公式为 $$x = 1$$');
    expect(normalizeMathDelimiters('价格：$100（原价$200），公式 $x = 1$')).toBe(
      '价格：$100（原价$200），公式 $$x = 1$$',
    );
    expect(normalizeMathDelimiters('原价$100，答案：$\\dfrac{1}{6}$')).toBe(
      '原价$100，答案：$$\\dfrac{1}{6}$$',
    );
    expect(normalizeMathDelimiters('原价 $100，公式 $$E=mc^2$$')).toBe('原价 $100，公式 $$E=mc^2$$');
    expect(normalizeMathDelimiters('价格 $100，代码 `$x$` 和 $y = 1$')).toBe(
      '价格 $100，代码 `$x$` 和 $$y = 1$$',
    );
  });

  it('converts LaTeX inline \\(...\\) and display \\[...\\] delimiters', () => {
    expect(normalizeMathDelimiters('行内 \\(a^2 + b^2 = c^2\\) 结束')).toBe(
      '行内 $$a^2 + b^2 = c^2$$ 结束',
    );
    expect(normalizeMathDelimiters('\\[\nP = \\frac{20}{120} = \\frac{1}{6}\n\\]')).toBe(
      '$$\nP = \\frac{20}{120} = \\frac{1}{6}\n$$',
    );
    expect(normalizeMathDelimiters('\\[ E = mc^2 \\]')).toBe('$$\nE = mc^2\n$$');
    expect(normalizeMathDelimiters('结果：\\[ \\frac{1}{6} \\]')).toBe(
      '结果：\n$$\n\\frac{1}{6}\n$$',
    );
    expect(normalizeMathDelimiters('> \\[ x = 1 \\]')).toBe('> $$\n> x = 1\n> $$');
  });

  it('preserves line counts when preserveLineNumbers is enabled', () => {
    const input = ['Line 1: \\(x + 1\\)', '\\[ E = mc^2 \\]', 'Line 3: $y = 2$'].join('\n');
    const output = normalizeMathDelimiters(input, { preserveLineNumbers: true });
    expect(output.split('\n')).toHaveLength(input.split('\n').length);
    expect(output).toBe(['Line 1: $$x + 1$$', '$$E = mc^2$$', 'Line 3: $$y = 2$$'].join('\n'));

    const multilineBlock = ['\\[', 'a + b', '\\]', 'after'].join('\n');
    const multilineOut = normalizeMathDelimiters(multilineBlock, { preserveLineNumbers: true });
    expect(multilineOut.split('\n')).toHaveLength(multilineBlock.split('\n').length);
    expect(multilineOut).toBe(['$$', 'a + b', '$$', 'after'].join('\n'));
  });

  it('leaves escaped markdown links, escaped backslashes, existing $$, and code untouched', () => {
    expect(normalizeMathDelimiters('\\[label\\](https://example.com)')).toBe(
      '\\[label\\](https://example.com)',
    );
    expect(normalizeMathDelimiters('\\\\(not math\\\\) and \\\\[not display\\\\]')).toBe(
      '\\\\(not math\\\\) and \\\\[not display\\\\]',
    );
    expect(normalizeMathDelimiters('keep $$\\$5 + \\$3$$ and $$x = 1$$')).toBe(
      'keep $$\\$5 + \\$3$$ and $$x = 1$$',
    );
    expect(normalizeMathDelimiters('inline `$x + y$` and ``\\(z\\)``')).toBe(
      'inline `$x + y$` and ``\\(z\\)``',
    );

    const fenced = [
      '```tex',
      '$x + y$',
      '\\(a + b\\)',
      '\\[c + d\\]',
      '```',
      'Outside $z = 1$',
    ].join('\n');
    expect(normalizeMathDelimiters(fenced)).toBe(
      ['```tex', '$x + y$', '\\(a + b\\)', '\\[c + d\\]', '```', 'Outside $$z = 1$$'].join('\n'),
    );
  });

  it('leaves incomplete delimiters untouched while streaming', () => {
    expect(normalizeMathDelimiters('答案：$\\dfrac{1}{6')).toBe('答案：$\\dfrac{1}{6');
    expect(normalizeMathDelimiters('公式：\\(a + b')).toBe('公式：\\(a + b');
    expect(normalizeMathDelimiters('块级：\\[\na + b')).toBe('块级：\\[\na + b');
  });
});
