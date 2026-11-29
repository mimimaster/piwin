/**
 * Normalize common LaTeX math delimiters (`$...$`, `\(...\)`, `\[...\]`) into
 * `$$...$$` so Streamdown's `@streamdown/math` (`singleDollarTextMath: false`)
 * renders all standard model outputs without turning currency or shell
 * variables (`$HOME`, `$100`, `$50`) into KaTeX.
 *
 * Skips fenced code blocks, inline code spans, existing `$$...$$` math, and
 * escaped delimiters (`\$`, `\\(` , `\\[` ).
 */

export type NormalizeMathDelimitersOptions = {
  /**
   * Keep line counts unchanged so AST line numbers stay aligned with the
   * original document (used by EnhancedMarkdownView for line comments).
   */
  preserveLineNumbers?: boolean;
};

function isHorizontalSpace(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

function isWhitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

function isAsciiAlnum(char: string | undefined): boolean {
  if (!char) return false;
  const code = char.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

function isBlockedAfterInlineDollarClose(char: string | undefined): boolean {
  // Reject closing `$` followed immediately by ASCII word chars or `\`, which
  // distinguishes currency/env vars (`$100-$200`, `$HOME/$PATH`,
  // `原价$100，答案：$\dfrac{1}{6}$`) from inline math.
  return isAsciiAlnum(char) || char === '_' || char === '\\';
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  let cursor = index - 1;
  while (cursor >= 0 && text[cursor] === '\\') {
    backslashes += 1;
    cursor -= 1;
  }
  return backslashes % 2 === 1;
}

function fenceMarkerAt(
  markdown: string,
  index: number,
): { char: '`' | '~'; length: number } | null {
  const char = markdown[index];
  if (char !== '`' && char !== '~') {
    return null;
  }
  let length = 0;
  while (markdown[index + length] === char) {
    length += 1;
  }
  return length >= 3 ? { char, length } : null;
}

function skipLeadingIndent(markdown: string, index: number): number {
  let cursor = index;
  let spaces = 0;
  while (spaces < 3 && markdown[cursor] === ' ') {
    spaces += 1;
    cursor += 1;
  }
  return cursor;
}

function isClosingFenceTail(markdown: string, index: number): boolean {
  let cursor = index;
  while (cursor < markdown.length) {
    const char = markdown[cursor];
    if (char === '\n' || char === '\r') {
      return true;
    }
    if (!isHorizontalSpace(char)) {
      return false;
    }
    cursor += 1;
  }
  return true;
}

function isOpeningBacktickFenceValid(markdown: string, afterTicks: number): boolean {
  let cursor = afterTicks;
  while (cursor < markdown.length) {
    const char = markdown[cursor];
    if (char === '\n' || char === '\r') {
      return true;
    }
    if (char === '`') {
      return false;
    }
    cursor += 1;
  }
  return true;
}

/** Find a blank line boundary (`\n\n` or `\r\n\r\n`) starting at or after `from`. */
function findBlankLine(text: string, from: number): number {
  let cursor = from;
  while (cursor < text.length) {
    const newline = text.indexOf('\n', cursor);
    if (newline === -1) return -1;
    let next = newline + 1;
    while (next < text.length && isHorizontalSpace(text[next])) {
      next += 1;
    }
    if (text[next] === '\r') {
      next += 1;
    }
    if (text[next] === '\n') {
      return newline;
    }
    cursor = newline + 1;
  }
  return -1;
}

/** Find matching exact-length closing backticks within the same paragraph. */
function findInlineCodeClose(text: string, openIndex: number, ticks: number, limit: number): number {
  let cursor = openIndex + ticks;
  while (cursor < limit) {
    if (text[cursor] === '`') {
      let run = 0;
      while (cursor + run < limit && text[cursor + run] === '`') {
        run += 1;
      }
      if (run === ticks) {
        return cursor;
      }
      cursor += run;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

function findClosingDoubleDollar(text: string, from: number): number {
  let cursor = from;
  while (cursor < text.length) {
    const char = text[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '$' && text[cursor + 1] === '$') {
      return cursor;
    }
    cursor += 1;
  }
  return -1;
}

function findClosingLatexBracket(
  text: string,
  from: number,
  closerChar: ')' | ']',
  limit: number,
): number {
  let cursor = from;
  while (cursor < limit - 1) {
    if (text[cursor] === '\\' && text[cursor + 1] === closerChar && !isEscaped(text, cursor)) {
      return cursor;
    }
    cursor += 1;
  }
  return -1;
}

function wrapInlineDoubleDollar(body: string): string {
  const prefix = body.startsWith('$') ? ' ' : '';
  const suffix = body.endsWith('$') ? ' ' : '';
  return `$$${prefix}${body}${suffix}$$`;
}

function hasBlankContent(body: string): boolean {
  return body.trim().length === 0;
}

function isAlreadyMultilineBlockBody(body: string): boolean {
  const firstNewline = body.indexOf('\n');
  if (firstNewline === -1) return false;
  const lastNewline = body.lastIndexOf('\n');
  const beforeFirst = body.slice(0, firstNewline);
  const afterLast = body.slice(lastNewline + 1);
  return /^[ \t\r]*$/.test(beforeFirst) && /^[ \t>]*$/.test(afterLast);
}

function extractLineBlockquotePrefix(beforeOnLine: string): string {
  const match = /^([ \t]*(?:>[ \t]?)+)/.exec(beforeOnLine);
  return match?.[1] ?? '';
}

function formatDisplayMathBlock(
  markdown: string,
  openIndex: number,
  closeIndex: number,
  body: string,
  preserveLineNumbers: boolean,
): string {
  const lineStart = markdown.lastIndexOf('\n', openIndex - 1) + 1;
  const beforeOnLine = markdown.slice(lineStart, openIndex);
  const afterCloseIndex = closeIndex + 2;
  const nextNewline = markdown.indexOf('\n', afterCloseIndex);
  const afterOnLine =
    nextNewline === -1
      ? markdown.slice(afterCloseIndex)
      : markdown.slice(afterCloseIndex, nextNewline);

  const onlyPrefixBefore = /^[ \t]*(?:>[ \t]?)*[ \t]*$/.test(beforeOnLine);
  const onlySpaceAfter = /^[ \t\r]*$/.test(afterOnLine);

  if (onlyPrefixBefore && onlySpaceAfter && isAlreadyMultilineBlockBody(body)) {
    return `$$${body}$$`;
  }

  if (preserveLineNumbers) {
    return wrapInlineDoubleDollar(body.trim());
  }

  const trimmed = body.trim();
  if (onlyPrefixBefore && onlySpaceAfter) {
    const continuationPrefix = beforeOnLine;
    const indentedBody =
      continuationPrefix.length > 0
        ? trimmed
            .split('\n')
            .map((line) =>
              line.startsWith(continuationPrefix) ? line : `${continuationPrefix}${line}`,
            )
            .join('\n')
        : trimmed;
    return `$$\n${indentedBody}\n${continuationPrefix}$$`;
  }

  const quotePrefix = extractLineBlockquotePrefix(beforeOnLine);
  const bodyLines =
    quotePrefix.length > 0
      ? trimmed
          .split('\n')
          .map((line) => (line.startsWith(quotePrefix) ? line : `${quotePrefix}${line}`))
          .join('\n')
      : trimmed;
  const leadingNewline = onlyPrefixBefore ? '' : `\n${quotePrefix}`;
  const trailingNewline = onlySpaceAfter ? '' : `\n${quotePrefix}`;
  return `${leadingNewline}$$\n${bodyLines}\n${quotePrefix}$$${trailingNewline}`;
}

/**
 * Scan from an opening single `$` for its closing single `$` on the same line.
 * Returns the index of the closing `$`, or -1 if this `$` is not a valid
 * inline math opener.
 */
function findSingleDollarCloseOnLine(markdown: string, openIndex: number): number {
  const prevChar = openIndex > 0 ? markdown[openIndex - 1] : undefined;
  const nextChar = markdown[openIndex + 1];
  if (isAsciiAlnum(prevChar) || !nextChar || isWhitespace(nextChar)) {
    return -1;
  }

  const lineEnd = markdown.indexOf('\n', openIndex + 1);
  const limit = lineEnd === -1 ? markdown.length : lineEnd;
  let cursor = openIndex + 1;

  while (cursor < limit) {
    const char = markdown[cursor];
    if (char === '\r') {
      return -1;
    }
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '`') {
      let ticks = 0;
      while (cursor + ticks < limit && markdown[cursor + ticks] === '`') {
        ticks += 1;
      }
      if (findInlineCodeClose(markdown, cursor, ticks, limit) !== -1) {
        // Inline math cannot wrap a Markdown inline code span.
        return -1;
      }
      cursor += ticks;
      continue;
    }
    if (char === '$') {
      if (markdown[cursor + 1] === '$') {
        return -1;
      }
      const charBeforeClose = markdown[cursor - 1];
      const charAfterClose = markdown[cursor + 1];
      if (
        cursor > openIndex + 1 &&
        !isWhitespace(charBeforeClose) &&
        !isBlockedAfterInlineDollarClose(charAfterClose)
      ) {
        return cursor;
      }
      // First unescaped `$` failed boundary checks; never skip past it to pair
      // with a later `$` (protects `原价$200，公式 $x = 1$`).
      return -1;
    }
    cursor += 1;
  }

  return -1;
}

export function normalizeMathDelimiters(
  markdown: string,
  options?: NormalizeMathDelimitersOptions,
): string {
  if (!markdown.includes('$') && !markdown.includes('\\(') && !markdown.includes('\\[')) {
    return markdown;
  }

  const preserveLineNumbers = options?.preserveLineNumbers ?? false;
  let output = '';
  let index = 0;
  let fence: { char: '`' | '~'; length: number } | null = null;
  let atLineStart = true;

  while (index < markdown.length) {
    if (atLineStart) {
      const afterIndent = skipLeadingIndent(markdown, index);
      const marker = fenceMarkerAt(markdown, afterIndent);
      if (marker) {
        const afterMarker = afterIndent + marker.length;
        const opensFence =
          !fence && (marker.char === '~' || isOpeningBacktickFenceValid(markdown, afterMarker));
        const closesFence =
          fence !== null &&
          marker.char === fence.char &&
          marker.length >= fence.length &&
          isClosingFenceTail(markdown, afterMarker);

        if (opensFence) {
          fence = marker;
        } else if (closesFence) {
          fence = null;
        }

        if (opensFence || closesFence) {
          const lineEnd = markdown.indexOf('\n', index);
          const consumeTo = lineEnd === -1 ? markdown.length : lineEnd + 1;
          output += markdown.slice(index, consumeTo);
          index = consumeTo;
          atLineStart = lineEnd !== -1;
          continue;
        }
      }
    }

    if (fence) {
      const nextNewline = markdown.indexOf('\n', index);
      const consumeTo = nextNewline === -1 ? markdown.length : nextNewline + 1;
      output += markdown.slice(index, consumeTo);
      index = consumeTo;
      atLineStart = nextNewline !== -1;
      continue;
    }

    const char = markdown[index] ?? '';

    if (char === '`') {
      let ticks = 0;
      while (markdown[index + ticks] === '`') {
        ticks += 1;
      }
      const blankLine = findBlankLine(markdown, index + ticks);
      const codeLimit = blankLine === -1 ? markdown.length : blankLine;
      const closer = findInlineCodeClose(markdown, index, ticks, codeLimit);
      if (closer === -1) {
        output += markdown.slice(index, codeLimit);
        index = codeLimit;
        atLineStart = false;
        continue;
      }
      const consumeTo = closer + ticks;
      output += markdown.slice(index, consumeTo);
      index = consumeTo;
      atLineStart = false;
      continue;
    }

    if (char === '\\') {
      const next = markdown[index + 1];
      if (next === '\\' || next === '$') {
        output += markdown.slice(index, index + 2);
        index += 2;
        atLineStart = false;
        continue;
      }

      if (next === '(') {
        const blankLine = findBlankLine(markdown, index + 2);
        const limit = blankLine === -1 ? markdown.length : blankLine;
        const close = findClosingLatexBracket(markdown, index + 2, ')', limit);
        if (close !== -1) {
          const body = markdown.slice(index + 2, close);
          if (!hasBlankContent(body)) {
            output += wrapInlineDoubleDollar(body);
            index = close + 2;
            atLineStart = false;
            continue;
          }
        }
        output += '\\(';
        index += 2;
        atLineStart = false;
        continue;
      }

      if (next === '[') {
        const blankLine = findBlankLine(markdown, index + 2);
        const limit = blankLine === -1 ? markdown.length : blankLine;
        const close = findClosingLatexBracket(markdown, index + 2, ']', limit);
        if (close !== -1 && markdown[close + 2] !== '(') {
          const body = markdown.slice(index + 2, close);
          if (!hasBlankContent(body)) {
            output += formatDisplayMathBlock(markdown, index, close, body, preserveLineNumbers);
            index = close + 2;
            atLineStart = false;
            continue;
          }
        }
        output += '\\[';
        index += 2;
        atLineStart = false;
        continue;
      }
    }

    if (char === '$' && markdown[index + 1] === '$') {
      const close = findClosingDoubleDollar(markdown, index + 2);
      if (close === -1) {
        output += markdown.slice(index);
        break;
      }
      const consumeTo = close + 2;
      const segment = markdown.slice(index, consumeTo);
      output += segment;
      index = consumeTo;
      atLineStart = segment.endsWith('\n');
      continue;
    }

    if (char === '$') {
      const close = findSingleDollarCloseOnLine(markdown, index);
      if (close !== -1) {
        const body = markdown.slice(index + 1, close);
        output += wrapInlineDoubleDollar(body);
        index = close + 1;
        atLineStart = false;
        continue;
      }
    }

    output += char;
    atLineStart = char === '\n';
    index += 1;
  }

  return output;
}
