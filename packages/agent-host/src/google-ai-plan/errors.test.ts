import { describe, expect, it } from 'vitest';
import { classifyGoogleInteractionsError } from './errors.js';

describe('classifyGoogleInteractionsError', () => {
  it('treats generic 429 as retryable per-minute rate limit', () => {
    const result = classifyGoogleInteractionsError({
      status: 429,
      headers: new Headers(),
      body: JSON.stringify({ error: { message: 'Resource exhausted, try again shortly.' } }),
      modelId: 'gemini-4-neon',
    });
    expect(result.final).toBe(false);
    expect(result.message).toContain('429');
  });

  it('marks daily quota 429 as final and formats Retry-After', () => {
    const result = classifyGoogleInteractionsError({
      status: 429,
      headers: new Headers({ 'retry-after': String(5 * 3600 + 18 * 60) }),
      body: JSON.stringify({
        error: {
          message: 'Rate limit exceeded for model gemini-4-neon (limit: 500 requests per day)',
        },
      }),
      modelId: 'gemini-4-neon',
    });
    expect(result.final).toBe(true);
    expect(result.message).toContain('Daily limit reached for gemini-4-neon (resets in 5h 18m)');
  });

  it('marks limit=0 QuotaFailure as not-on-plan and final', () => {
    const result = classifyGoogleInteractionsError({
      status: 429,
      headers: new Headers(),
      body: JSON.stringify({
        error: {
          message: 'Quota exceeded',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'RequestsPerDay', quotaValue: '0' }],
            },
          ],
        },
      }),
      modelId: 'gemini-4-hydrogen',
    });
    expect(result.final).toBe(true);
    expect(result.message).toContain('gemini-4-hydrogen is not available on the Google AI Ultra plan');
  });

  it('parses JSON array and SSE error bodies for 401 and 403', () => {
    const array401 = classifyGoogleInteractionsError({
      status: 401,
      headers: new Headers(),
      body: JSON.stringify([{ error: { message: 'Invalid token' } }]),
      modelId: 'gemini-4-neon',
    });
    expect(array401.message).toContain('Sign in again in Settings → OAuth');

    const sse403 = classifyGoogleInteractionsError({
      status: 403,
      headers: new Headers(),
      body: 'event: error\ndata: {"error":{"message":"Permission denied","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]}}\n',
      modelId: 'gemini-4-neon',
    });
    expect(sse403.message).toContain('Sign in again in Settings → OAuth');

    const ineligible403 = classifyGoogleInteractionsError({
      status: 403,
      headers: new Headers(),
      body: JSON.stringify({ error: { message: 'Plan required' } }),
      modelId: 'gemini-4-neon',
    });
    expect(ineligible403.message).toContain('does not have an eligible Google AI Ultra plan');
  });
});
