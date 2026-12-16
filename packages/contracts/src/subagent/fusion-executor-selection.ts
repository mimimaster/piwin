/**
 * Session selection, not a user-registerable scheme id. The existing composer
 * profile, prompt and resume contracts carry this opaque, non-secret value.
 */
import type { ModelRef } from '../host/host.js';
import { OrchestrationSchemeError } from './orchestration-scheme-ids.js';

const PREFIX = 'fusion:executor:';
const MAX_LENGTH = 256; // Remote resume projection's scheme selection limit.
type ExecutorModel = Pick<ModelRef, 'providerId' | 'modelId'>;

export function isFusionExecutorSelection(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function fusionExecutorSelection(model: ExecutorModel): string | undefined {
  if (![model.providerId, model.modelId].every(
    (value) => value !== '' && value.trim() === value && !/[\x00-\x1f\x7f]/u.test(value),
  )) return undefined;
  try {
    const token = PREFIX + encodeURIComponent(JSON.stringify([model.providerId, model.modelId]));
    return token.length <= MAX_LENGTH ? token : undefined;
  } catch {
    return undefined;
  }
}

export function parseFusionExecutorSelection(value: string): ExecutorModel | undefined {
  if (!isFusionExecutorSelection(value)) return undefined;
  try {
    if (value.length > MAX_LENGTH) throw new Error();
    const pair: unknown = JSON.parse(decodeURIComponent(value.slice(PREFIX.length)));
    if (!Array.isArray(pair) || pair.length !== 2 ||
        typeof pair[0] !== 'string' || typeof pair[1] !== 'string') throw new Error();
    const model = { providerId: pair[0], modelId: pair[1] };
    if (fusionExecutorSelection(model) !== value) throw new Error();
    return model;
  } catch {
    throw new OrchestrationSchemeError('invalid-scheme', 'Invalid Fusion executor selection');
  }
}
