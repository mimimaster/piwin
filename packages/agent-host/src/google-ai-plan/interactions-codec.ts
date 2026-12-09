/**
 * Request/response codec for Google Interactions API (`:createPerUserQuota`).
 * Stateless use only (`store: false`), converting Pi transcripts into typed
 * interaction steps and parsing SSE step events into Pi stream events.
 */

import {
  calculateCost,
  clampThinkingLevel,
  getCurrentSystemPrompt,
  getCurrentTools,
  normalizeContext,
  parseJsonWithRepair,
  parseStreamingJson,
  withoutInitialSystemMessage,
  type Api,
  type AssistantMessage,
  type AssistantMessageEvent,
  type Context,
  type ImageContent,
  type JsonObject,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type StopReason,
  type TextContent,
  type Tool,
  type ToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { getJsonSchemaToolParameters } from '@earendil-works/pi-ai/api/constrained-sampling';
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages';

export type InteractionsThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export type InteractionsTextPart = { type: 'text'; text: string };
export type InteractionsImagePart = { type: 'image'; mime_type: string; data: string };
export type InteractionsContentPart = InteractionsTextPart | InteractionsImagePart;

export type InteractionsStep =
  | { type: 'user_input'; content: InteractionsContentPart[] }
  | { type: 'thought'; signature?: string; summary?: InteractionsTextPart[] }
  | { type: 'model_output'; content?: InteractionsTextPart[] }
  | {
      type: 'function_call';
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: 'function_result';
      call_id: string;
      name: string;
      result: string | InteractionsContentPart[];
      is_error?: boolean;
    };

export type InteractionsUsage = {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_cached_tokens?: number;
  total_thought_tokens?: number;
  total_tokens?: number;
};

export type InteractionsSseEvent =
  | { event_type: 'step.start'; index: number; step: InteractionsStep }
  | {
      event_type: 'step.delta';
      index: number;
      delta: {
        type?: string;
        text?: string;
        content?: { type?: string; text?: string };
        signature?: string;
        arguments?: string;
      };
    }
  | { event_type: 'step.stop'; index: number }
  | {
      event_type: 'interaction.completed';
      interaction: { id?: string; status: string; usage?: InteractionsUsage };
    }
  | { event_type: 'error'; error?: { message?: string } };

export type InteractionsRequest = {
  model: string;
  store: false;
  stream: true;
  input: InteractionsStep[];
  system_instruction?: string;
  tools?: Array<{
    type: 'function';
    name: string;
    description: string;
    parameters: Tool['parameters'];
  }>;
  generation_config?: {
    thinking_level?: InteractionsThinkingLevel;
    thinking_summaries?: 'auto';
    max_output_tokens?: number;
    tool_choice?: 'auto' | 'none' | 'any';
  };
};

/** Signature sentinel Google documents for replaying unsigned function calls. */
const SKIP_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';

export function sanitizeSurrogates(text: string): string {
  return text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '',
  );
}

export function resolveInteractionsThinkingLevel(
  model: Model<Api>,
  options?: SimpleStreamOptions,
): InteractionsThinkingLevel | undefined {
  const clamped = clampThinkingLevel(model, options?.reasoning ?? 'off');
  if (clamped === 'off') {
    return undefined;
  }
  const mapped = model.thinkingLevelMap?.[clamped] ?? clamped;
  switch (mapped) {
    case 'minimal':
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
      return mapped;
    case 'max':
      return 'xhigh';
    default:
      return undefined;
  }
}

export function buildInteractionsRequest(
  model: Model<Api>,
  context: Context | TranscriptContext,
  options: (SimpleStreamOptions & { toolChoice?: 'auto' | 'none' | 'any' }) | undefined,
): InteractionsRequest {
  const transcript = normalizeContext(context);
  const systemInstruction = getCurrentSystemPrompt(transcript.messages).trim();
  const tools = getCurrentTools(transcript.messages);
  const thinkingLevel = resolveInteractionsThinkingLevel(model, options);

  const generationConfig: NonNullable<InteractionsRequest['generation_config']> = {};
  if (thinkingLevel) {
    generationConfig.thinking_level = thinkingLevel;
    generationConfig.thinking_summaries = 'auto';
  }
  if (options?.maxTokens !== undefined) {
    generationConfig.max_output_tokens = options.maxTokens;
  }
  if (tools.length > 0 && options?.toolChoice) {
    generationConfig.tool_choice = options.toolChoice;
  }

  return {
    model: model.id,
    store: false,
    stream: true,
    ...(systemInstruction ? { system_instruction: sanitizeSurrogates(systemInstruction) } : {}),
    ...(tools.length > 0
      ? {
          tools: tools.map((tool) => ({
            type: 'function' as const,
            name: tool.name,
            description: tool.description,
            parameters: getJsonSchemaToolParameters(tool, false),
          })),
        }
      : {}),
    ...(Object.keys(generationConfig).length > 0 ? { generation_config: generationConfig } : {}),
    input: convertMessages(model, withoutInitialSystemMessage(transcript.messages)),
  };
}

function convertMessages(model: Model<Api>, rawMessages: Message[]): InteractionsStep[] {
  const messages = transformMessages(rawMessages, model);
  const steps: InteractionsStep[] = [];

  for (const message of messages) {
    if (message.role === 'user') {
      const content =
        typeof message.content === 'string'
          ? [{ type: 'text' as const, text: sanitizeSurrogates(message.content) }]
          : message.content.map(convertContent);
      if (content.length > 0) {
        steps.push({ type: 'user_input', content });
      }
    } else if (message.role === 'assistant') {
      let signed = false;
      for (const block of message.content) {
        if (block.type === 'thinking') {
          signed ||= Boolean(block.thinkingSignature);
          steps.push({
            type: 'thought',
            ...(block.thinkingSignature ? { signature: block.thinkingSignature } : {}),
            ...(block.thinking.trim()
              ? { summary: [{ type: 'text', text: sanitizeSurrogates(block.thinking) }] }
              : {}),
          });
        } else if (block.type === 'text') {
          if (!block.text) continue;
          const previous = steps.at(-1);
          const text = { type: 'text' as const, text: sanitizeSurrogates(block.text) };
          if (previous?.type === 'model_output') {
            previous.content = [...(previous.content ?? []), text];
          } else {
            steps.push({ type: 'model_output', content: [text] });
          }
        } else if (block.type === 'toolCall') {
          if (!signed) {
            steps.push({ type: 'thought', signature: SKIP_THOUGHT_SIGNATURE });
            signed = true;
          }
          steps.push({
            type: 'function_call',
            id: block.id,
            name: block.name,
            arguments: block.arguments,
          });
        }
      }
    } else if (message.role === 'toolResult') {
      const images = message.content.filter((part): part is ImageContent => part.type === 'image');
      const text = message.content
        .filter((part): part is TextContent => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      steps.push({
        type: 'function_result',
        call_id: message.toolCallId,
        name: message.toolName,
        result:
          images.length > 0
            ? [
                ...(text ? [{ type: 'text' as const, text: sanitizeSurrogates(text) }] : []),
                ...images.map(convertContent),
              ]
            : sanitizeSurrogates(text),
        ...(message.isError ? { is_error: true } : {}),
      });
    }
  }
  return steps;
}

function convertContent(content: TextContent | ImageContent): InteractionsContentPart {
  return content.type === 'text'
    ? { type: 'text', text: sanitizeSurrogates(content.text) }
    : { type: 'image', mime_type: content.mimeType, data: content.data };
}

export class StepConverter {
  status: string | undefined;
  private readonly model: Model<Api>;
  private readonly output: AssistantMessage;
  private readonly emit: (event: AssistantMessageEvent) => void;
  private readonly blocks = new Map<number, number>();
  private readonly toolArgsText = new Map<number, string>();

  constructor(
    model: Model<Api>,
    output: AssistantMessage,
    emit: (event: AssistantMessageEvent) => void,
  ) {
    this.model = model;
    this.output = output;
    this.emit = emit;
  }

  handle(event: InteractionsSseEvent): void {
    switch (event.event_type) {
      case 'step.start':
        this.start(event.index, event.step);
        break;
      case 'step.delta':
        this.delta(event.index, event.delta);
        break;
      case 'step.stop':
        this.stop(event.index);
        break;
      case 'interaction.completed': {
        const { status, usage, id } = event.interaction;
        if (!this.output.responseId && id) {
          this.output.responseId = id;
        }
        if (usage) {
          this.setUsage(usage);
        }
        this.status = status;
        break;
      }
      case 'error':
        throw new Error(event.error?.message ?? 'Google stream error');
    }
  }

  private start(index: number, step: InteractionsStep): void {
    const content = this.output.content;
    if (step.type === 'thought') {
      content.push({
        type: 'thinking',
        thinking: '',
        ...(step.signature ? { thinkingSignature: step.signature } : {}),
      });
      this.blocks.set(index, content.length - 1);
      this.emit({ type: 'thinking_start', contentIndex: content.length - 1, partial: this.output });
    } else if (step.type === 'model_output') {
      content.push({ type: 'text', text: '' });
      this.blocks.set(index, content.length - 1);
      this.emit({ type: 'text_start', contentIndex: content.length - 1, partial: this.output });
    } else if (step.type === 'function_call') {
      const initialArgs: JsonObject =
        step.arguments && typeof step.arguments === 'object' ? ({ ...step.arguments } as JsonObject) : {};
      content.push({ type: 'toolCall', id: step.id, name: step.name, arguments: initialArgs });
      this.blocks.set(index, content.length - 1);
      this.toolArgsText.set(index, '');
      this.emit({ type: 'toolcall_start', contentIndex: content.length - 1, partial: this.output });
    }
  }

  private delta(
    index: number,
    delta: Extract<InteractionsSseEvent, { event_type: 'step.delta' }>['delta'],
  ): void {
    const contentIndex = this.blocks.get(index);
    if (contentIndex === undefined) return;
    const block = this.output.content[contentIndex];
    if (!block) return;

    if (delta.type === 'text' && block.type === 'text' && typeof delta.text === 'string') {
      block.text += delta.text;
      this.emit({ type: 'text_delta', contentIndex, delta: delta.text, partial: this.output });
    } else if (delta.type === 'thought_summary' && block.type === 'thinking') {
      const text = delta.content?.type === 'text' ? (delta.content.text ?? '') : '';
      if (!text) return;
      block.thinking += text;
      this.emit({ type: 'thinking_delta', contentIndex, delta: text, partial: this.output });
    } else if (delta.type === 'thought_signature' && block.type === 'thinking') {
      block.thinkingSignature = (block.thinkingSignature ?? '') + (delta.signature ?? '');
    } else if (
      delta.type === 'arguments_delta' &&
      block.type === 'toolCall' &&
      typeof delta.arguments === 'string' &&
      delta.arguments.length > 0
    ) {
      const next = (this.toolArgsText.get(index) ?? '') + delta.arguments;
      this.toolArgsText.set(index, next);
      block.arguments = parseStreamingJson(next);
      this.emit({
        type: 'toolcall_delta',
        contentIndex,
        delta: delta.arguments,
        partial: this.output,
      });
    }
  }

  private stop(index: number): void {
    const contentIndex = this.blocks.get(index);
    if (contentIndex === undefined) return;
    this.blocks.delete(index);
    const block = this.output.content[contentIndex];
    if (!block) return;

    if (block.type === 'text') {
      this.emit({ type: 'text_end', contentIndex, content: block.text, partial: this.output });
    } else if (block.type === 'thinking') {
      this.emit({
        type: 'thinking_end',
        contentIndex,
        content: block.thinking,
        partial: this.output,
      });
    } else if (block.type === 'toolCall') {
      const rawArgs = this.toolArgsText.get(index);
      this.toolArgsText.delete(index);
      if (rawArgs && rawArgs.trim().length > 0) {
        try {
          const parsed = parseJsonWithRepair<unknown>(rawArgs);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            block.arguments = parsed as JsonObject;
          }
        } catch {
          // Keep last partial parse if final repair still fails.
        }
      }
      this.emit({ type: 'toolcall_end', contentIndex, toolCall: block, partial: this.output });
    }
  }

  private setUsage(usage: InteractionsUsage): void {
    const cached = usage.total_cached_tokens ?? 0;
    const thought = usage.total_thought_tokens ?? 0;
    this.output.usage = {
      input: Math.max(0, (usage.total_input_tokens ?? 0) - cached),
      output: (usage.total_output_tokens ?? 0) + thought,
      cacheRead: cached,
      cacheWrite: 0,
      reasoning: thought,
      totalTokens: usage.total_tokens ?? 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(this.model, this.output.usage);
  }
}

export function mapInteractionStatus(
  status: string,
): Extract<StopReason, 'stop' | 'toolUse' | 'length' | 'error'> {
  switch (status) {
    case 'completed':
      return 'stop';
    case 'requires_action':
      return 'toolUse';
    case 'incomplete':
      return 'length';
    default:
      return 'error';
  }
}

export async function* readInteractionsSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<InteractionsSseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines: string[] = [];

  const flushEvent = (): InteractionsSseEvent | undefined => {
    if (dataLines.length === 0) return undefined;
    const data = dataLines.join('\n').trim();
    dataLines = [];
    if (!data || data === '[DONE]') return undefined;
    return JSON.parse(data) as InteractionsSseEvent;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      }
      if (done) {
        buffer += decoder.decode().replace(/\r\n/g, '\n');
      }

      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line === '') {
          const event = flushEvent();
          if (event) yield event;
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
        newline = buffer.indexOf('\n');
      }

      if (done) {
        if (buffer.startsWith('data:')) {
          dataLines.push(buffer.slice(5).trimStart());
        }
        const event = flushEvent();
        if (event) yield event;
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
