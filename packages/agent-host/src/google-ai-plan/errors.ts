/**
 * Error responses of the Google AI Ultra plan endpoint (`:createPerUserQuota`),
 * turned into actionable messages for the user.
 *
 * Bodies arrive as a JSON object, a JSON array of `google.rpc.Status` objects
 * (401 and gateway 403s), or an SSE `event: error` frame.
 */

export interface GoogleInteractionsError {
  message: string;
  final: boolean;
}

interface ErrorBody {
  message: string;
  reason?: string;
  perDayQuota?: { limit?: number };
}

type RateLimit =
  | { kind: 'per-minute' }
  | { kind: 'not-on-plan' }
  | { kind: 'daily'; resetInMessage: boolean };

const PLANS_URL = 'https://one.google.com/ai';
const SIGN_IN_AGAIN = 'Sign in again in Settings → OAuth.';

/** Classify a non-2xx response: Google's message plus a hint, and whether a 429 must not be retried. */
export function classifyGoogleInteractionsError(input: {
  status: number;
  headers: Headers;
  body: string;
  modelId: string;
}): GoogleInteractionsError {
  const { status, headers, modelId } = input;
  const error = parseErrorBody(input.body);
  const message = (hint: string | undefined) =>
    [String(status), error.message, hint].filter(Boolean).join(' ');

  if (status === 429) {
    const limit = classifyRateLimit(error);
    switch (limit.kind) {
      case 'per-minute':
        return { message: message(undefined), final: false };
      case 'not-on-plan':
        return { message: message(notOnPlan(modelId)), final: true };
      case 'daily': {
        const reset = limit.resetInMessage ? '' : formatReset(headers);
        const hint = `Daily limit reached for ${modelId}${reset}: switch to another model, or use a Gemini API key.`;
        return { message: message(hint), final: true };
      }
    }
  }
  return { message: message(hintFor(status, error, modelId)), final: false };
}

function classifyRateLimit(error: ErrorBody): RateLimit {
  const dailyMessage = /reached today's .*? limit/i.test(error.message);
  const perDayMessage =
    /rate limit exceeded(?: for model \S+)? \(limit: (\d+) (?:tokens|requests) per day\)/i.exec(
      error.message,
    );
  if (!dailyMessage && !perDayMessage && !error.perDayQuota) {
    return { kind: 'per-minute' };
  }
  if (error.perDayQuota?.limit === 0 || perDayMessage?.[1] === '0') {
    return { kind: 'not-on-plan' };
  }
  return { kind: 'daily', resetInMessage: dailyMessage };
}

function hintFor(status: number, error: ErrorBody, modelId: string): string | undefined {
  if (status === 400 && /not supported for per-user quota/i.test(error.message)) {
    return notOnPlan(modelId);
  }
  if (status === 401) {
    return SIGN_IN_AGAIN;
  }
  if (
    status === 403 &&
    (error.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
      /insufficient authentication scopes/i.test(error.message))
  ) {
    return SIGN_IN_AGAIN;
  }
  if (
    status === 403 &&
    (error.reason === 'SERVICE_DISABLED' ||
      /oauth client is not authorized/i.test(error.message))
  ) {
    return 'The Google AI Ultra plan is currently unavailable.';
  }
  if (status === 402 || status === 403) {
    return `Your Google account does not have an eligible Google AI Ultra plan. Upgrade at ${PLANS_URL}, or use a Gemini API key.`;
  }
  return undefined;
}

function notOnPlan(modelId: string): string {
  return `${modelId} is not available on the Google AI Ultra plan. Choose another model.`;
}

function formatReset(headers: Headers): string {
  const seconds = Number(headers.get('retry-after'));
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const totalMinutes = Math.ceil(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return ` (resets in ${hours > 0 ? `${hours}h ` : ''}${minutes}m)`;
}

function parseErrorBody(body: string): ErrorBody {
  const trimmed = body.trim();
  const json = /^[[{]/.test(trimmed)
    ? trimmed
    : trimmed
        .split('\n')
        .find((line) => line.startsWith('data:'))
        ?.slice(5)
        .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(json ?? '');
  } catch {
    return { message: trimmed };
  }
  const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
  const error = (first as { error?: { message?: unknown; details?: unknown } } | null)?.error;
  if (typeof error?.message !== 'string') {
    return { message: trimmed };
  }
  const details = Array.isArray(error.details)
    ? (error.details as Record<string, unknown>[])
    : [];
  const reason = details.find((detail) =>
    String(detail['@type']).endsWith('google.rpc.ErrorInfo'),
  )?.reason;
  const violations = details.find((detail) =>
    String(detail['@type']).endsWith('google.rpc.QuotaFailure'),
  )?.violations;
  const perDay = Array.isArray(violations)
    ? (violations as { quotaId?: unknown; quotaValue?: unknown }[]).find(
        (violation) =>
          typeof violation.quotaId === 'string' && violation.quotaId.includes('PerDay'),
      )
    : undefined;
  const value = perDay?.quotaValue;
  const limit =
    typeof value === 'number' || (typeof value === 'string' && value.trim())
      ? Number(value)
      : NaN;
  return {
    message: error.message,
    ...(typeof reason === 'string' ? { reason } : {}),
    ...(perDay ? { perDayQuota: Number.isFinite(limit) ? { limit } : {} } : {}),
  };
}
