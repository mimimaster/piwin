import type { Api, AssistantMessage, Context, Model } from '@earendil-works/pi-ai';
import { Type } from 'typebox';
import { describe, expect, it, vi } from 'vitest';
import { GOOGLE_AI_PLAN_MODELS } from './protocol.js';
import { streamGoogleInteractions } from './stream.js';

function sseResponse(events: unknown[]): Response {
  const chunks = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`${chunks}data: [DONE]\n\n`));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const neonModel = GOOGLE_AI_PLAN_MODELS.find((model) => model.id === 'gemini-4-neon')!;

describe('streamGoogleInteractions', () => {
  it('sends Interactions API request and streams thinking, text, tool calls, and usage', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return sseResponse([
        { event_type: 'step.start', index: 0, step: { type: 'thought', signature: 'sig-1' } },
        {
          event_type: 'step.delta',
          index: 0,
          delta: { type: 'thought_summary', content: { type: 'text', text: 'Let me check' } },
        },
        { event_type: 'step.stop', index: 0 },
        { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'Calling tool' } },
        { event_type: 'step.stop', index: 1 },
        {
          event_type: 'step.start',
          index: 2,
          step: { type: 'function_call', id: 'call-1', name: 'read_file', arguments: {} },
        },
        {
          event_type: 'step.delta',
          index: 2,
          delta: { type: 'arguments_delta', arguments: '{"path":"README.md"}' },
        },
        { event_type: 'step.stop', index: 2 },
        {
          event_type: 'interaction.completed',
          interaction: {
            id: 'int-1',
            status: 'requires_action',
            usage: {
              total_input_tokens: 120,
              total_cached_tokens: 20,
              total_output_tokens: 30,
              total_thought_tokens: 10,
              total_tokens: 160,
            },
          },
        },
      ]);
    });

    const otherAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'openai-responses',
      provider: 'openai',
      model: 'gpt-5',
      content: [{ type: 'toolCall', id: 'prev-1', name: 'echo', arguments: { text: 'hi' } }],
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'toolUse',
      timestamp: 1,
    };

    const context: Context = {
      systemPrompt: 'Be concise.',
      messages: [
        { role: 'user', content: 'Hi', timestamp: 1 },
        otherAssistant,
        {
          role: 'toolResult',
          toolCallId: 'prev-1',
          toolName: 'echo',
          content: [{ type: 'text', text: 'ok' }],
          isError: false,
          timestamp: 2,
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look at this' },
            { type: 'image', mimeType: 'image/png', data: 'AQID' },
          ],
          timestamp: 3,
        },
      ],
      tools: [
        {
          name: 'read_file',
          description: 'Read a file',
          parameters: Type.Object({ path: Type.String() }),
        },
      ],
    };

    const stream = streamGoogleInteractions(neonModel as Model<Api>, context, {
      apiKey: 'ultra-token-1',
      reasoning: 'xhigh',
      fetch: fetchMock,
    });
    const final = await stream.result();

    expect(capturedUrl).toBe('https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota');
    expect(capturedHeaders.authorization).toBe('Bearer ultra-token-1');
    expect(capturedHeaders['user-agent']).toMatch(/^pi\//);
    expect(capturedBody.store).toBe(false);
    expect(capturedBody.stream).toBe(true);
    expect(capturedBody.system_instruction).toBe('Be concise.');
    expect(capturedBody.generation_config).toMatchObject({
      thinking_level: 'xhigh',
      thinking_summaries: 'auto',
    });

    const inputSteps = capturedBody.input as Array<{ type: string; signature?: string }>;
    expect(inputSteps.some((step) => step.type === 'thought' && step.signature === 'skip_thought_signature_validator')).toBe(true);
    expect(final.stopReason).toBe('toolUse');
    expect(final.responseId).toBe('int-1');
    expect(final.content).toEqual([
      { type: 'thinking', thinking: 'Let me check', thinkingSignature: 'sig-1' },
      { type: 'text', text: 'Calling tool' },
      { type: 'toolCall', id: 'call-1', name: 'read_file', arguments: { path: 'README.md' } },
    ]);
    expect(final.usage).toMatchObject({
      input: 100,
      cacheRead: 20,
      output: 40,
      reasoning: 10,
      totalTokens: 160,
    });
  });

  it('retries per-minute 429 and stops immediately on daily 429', async () => {
    let calls = 0;
    const retryFetch = vi.fn<typeof fetch>(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: 'Try again shortly' } }), {
          status: 429,
          headers: { 'retry-after-ms': '1' },
        });
      }
      return sseResponse([
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Recovered' } },
        { event_type: 'step.stop', index: 0 },
        { event_type: 'interaction.completed', interaction: { status: 'completed' } },
      ]);
    });

    const okResult = await streamGoogleInteractions(
      neonModel as Model<Api>,
      { messages: [{ role: 'user', content: 'hi', timestamp: 1 }] },
      { apiKey: 'tok', fetch: retryFetch, maxRetries: 1 },
    ).result();
    expect(calls).toBe(2);
    expect(okResult.stopReason).toBe('stop');

    const dailyFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          error: { message: 'Rate limit exceeded (limit: 100 requests per day)' },
        }),
        { status: 429 },
      ),
    );
    const errResult = await streamGoogleInteractions(
      neonModel as Model<Api>,
      { messages: [{ role: 'user', content: 'hi', timestamp: 1 }] },
      { apiKey: 'tok', fetch: dailyFetch, maxRetries: 2 },
    ).result();
    expect(dailyFetch).toHaveBeenCalledTimes(1);
    expect(errResult.stopReason).toBe('error');
    expect(errResult.errorMessage).toContain('Daily limit reached');
  });
});
