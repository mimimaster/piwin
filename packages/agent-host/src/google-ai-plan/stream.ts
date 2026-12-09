/**
 * Stream transport for the Google AI Ultra plan Interactions API
 * (`POST <baseUrl>/interactions:createPerUserQuota`).
 */

import {
  createAssistantMessageEventStream,
  normalizeContext,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  type Model,
  type ProviderHeaders,
  type SimpleStreamOptions,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { buildBaseOptions } from '@earendil-works/pi-ai/api/simple-options';
import { classifyGoogleInteractionsError } from './errors.js';
import {
  buildInteractionsRequest,
  mapInteractionStatus,
  readInteractionsSse,
  StepConverter,
} from './interactions-codec.js';

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_MAX_RETRY_DELAY_MS = 60_000;
const PI_COMPAT_USER_AGENT_VERSION = '1.6.1';

class GoogleInteractionsResponseError extends Error {
  readonly status: number;
  readonly headers: Headers;

  constructor(status: number, headers: Headers, message: string) {
    super(message);
    this.name = 'GoogleInteractionsResponseError';
    this.status = status;
    this.headers = headers;
  }
}

function defaultPiUserAgent(): string {
  return `pi/${PI_COMPAT_USER_AGENT_VERSION} (${process.platform}; node/${process.version}; ${process.arch})`;
}

function buildRequestHeaders(
  apiKey: string | undefined,
  extraHeaders: ProviderHeaders | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'text/event-stream',
    'content-type': 'application/json',
    'user-agent': defaultPiUserAgent(),
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  if (extraHeaders) {
    for (const [name, value] of Object.entries(extraHeaders)) {
      const lower = name.toLowerCase();
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === lower) {
          delete headers[existing];
        }
      }
      if (value !== null) {
        headers[name] = value;
      }
    }
  }
  return headers;
}

function hasAuthorizationHeader(headers: Record<string, string>): boolean {
  return Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === 'authorization' && value.trim().length > 0,
  );
}

function responseHeadersRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

function computeRetryDelayMs(
  error: GoogleInteractionsResponseError,
  retryIndex: number,
  maxRetryDelayMs: number | undefined,
): number {
  const cap = maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  const checkCap = (ms: number) => {
    if (cap > 0 && ms > cap) {
      throw new Error(
        `Server requested ${Math.ceil(ms / 1000)}s retry delay (max: ${Math.ceil(cap / 1000)}s). ${error.message}`,
      );
    }
    return Math.max(0, ms);
  };
  const retryAfterMs = error.headers.get('retry-after-ms');
  if (retryAfterMs) {
    const parsed = Number.parseFloat(retryAfterMs);
    if (!Number.isNaN(parsed)) return checkCap(parsed);
  }
  const retryAfter = error.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number.parseFloat(retryAfter);
    const delayMs = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
    if (!Number.isNaN(delayMs)) return checkCap(delayMs);
  }
  const exponential = Math.min(0.5 * 2 ** retryIndex, 8) * 1000;
  return exponential * (1 - Math.random() * 0.25);
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRetry(
  runAttempt: () => Promise<Response>,
  options: { maxRetries?: number; maxRetryDelayMs?: number; signal?: AbortSignal },
): Promise<Response> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  let retriesRemaining = maxRetries;
  for (;;) {
    try {
      return await runAttempt();
    } catch (error) {
      if (options.signal?.aborted) {
        throw Object.assign(new Error('Request aborted'), { name: 'AbortError' });
      }
      if (
        retriesRemaining <= 0 ||
        !(error instanceof GoogleInteractionsResponseError) ||
        !isRetryableStatus(error.status)
      ) {
        throw error;
      }
      const retryIndex = maxRetries - retriesRemaining;
      retriesRemaining -= 1;
      await abortableSleep(
        computeRetryDelayMs(error, retryIndex, options.maxRetryDelayMs),
        options.signal,
      );
    }
  }
}

export function streamGoogleInteractions(
  model: Model<Api>,
  context: Context | TranscriptContext,
  options?: SimpleStreamOptions,
): AssistantMessageEventStream {
  const eventStream = createAssistantMessageEventStream();

  void (async () => {
    const output: AssistantMessage = {
      role: 'assistant',
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'pending',
      timestamp: Date.now(),
    };

    try {
      const transcript = normalizeContext(context);
      const baseOptions = buildBaseOptions(model, transcript, options);
      const headers = buildRequestHeaders(baseOptions.apiKey, baseOptions.headers);
      if (!hasAuthorizationHeader(headers)) {
        throw new Error(`No credentials for provider: ${model.provider}`);
      }

      const url = `${model.baseUrl.replace(/\/+$/u, '')}/interactions:createPerUserQuota`;
      let payload: unknown = buildInteractionsRequest(model, transcript, {
        ...options,
        ...(baseOptions.maxTokens !== undefined ? { maxTokens: baseOptions.maxTokens } : {}),
      });
      const nextPayload = await options?.onPayload?.(payload, model);
      if (nextPayload !== undefined) {
        payload = nextPayload;
      }

      const response = await fetchWithRetry(
        async () => {
          const timeoutMs = options?.timeoutMs;
          const headerTimeout = new AbortController();
          const timer =
            timeoutMs !== undefined && timeoutMs > 0
              ? setTimeout(
                  () =>
                    headerTimeout.abort(
                      new Error(`Google response headers timed out after ${timeoutMs}ms`),
                    ),
                  timeoutMs,
                )
              : undefined;
          const signal = options?.signal
            ? AbortSignal.any([options.signal, headerTimeout.signal])
            : headerTimeout.signal;

          let res: Response;
          try {
            res = await (options?.fetch ?? globalThis.fetch)(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload),
              signal,
            });
          } finally {
            clearTimeout(timer);
          }

          await options?.onResponse?.(
            { status: res.status, headers: responseHeadersRecord(res.headers) },
            model,
          );
          if (!res.ok) {
            const error = classifyGoogleInteractionsError({
              status: res.status,
              headers: res.headers,
              body: await res.text(),
              modelId: model.id,
            });
            throw error.final
              ? new Error(error.message)
              : new GoogleInteractionsResponseError(res.status, res.headers, error.message);
          }
          return res;
        },
        {
          ...(options?.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
          ...(options?.maxRetryDelayMs !== undefined
            ? { maxRetryDelayMs: options.maxRetryDelayMs }
            : {}),
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        },
      );

      if (!response.body) {
        throw new Error(`${model.provider} response has no body`);
      }

      eventStream.push({ type: 'start', partial: output });
      const converter = new StepConverter(model, output, (event) => eventStream.push(event));
      for await (const event of readInteractionsSse(response.body)) {
        converter.handle(event);
        if (converter.status !== undefined) break;
      }

      if (options?.signal?.aborted) {
        throw new Error('Request was aborted');
      }
      if (converter.status === undefined) {
        throw new Error('Google stream ended before interaction.completed');
      }
      output.rawStopReason = converter.status;
      const reason = mapInteractionStatus(converter.status);
      if (reason === 'error') {
        throw new Error(`Interaction ended with status ${converter.status}`);
      }
      output.stopReason = reason;
      eventStream.push({ type: 'done', reason, message: output });
      eventStream.end();
    } catch (error) {
      output.stopReason = options?.signal?.aborted ? 'aborted' : 'error';
      output.errorMessage = error instanceof Error ? error.message : String(error);
      eventStream.push({ type: 'error', reason: output.stopReason, error: output });
      eventStream.end();
    }
  })();

  return eventStream;
}
