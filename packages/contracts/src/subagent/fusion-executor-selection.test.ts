import { describe, expect, it } from 'vitest';
import { fusionExecutorSelection, parseFusionExecutorSelection } from './fusion-executor-selection.js';
import { isValidOrchestrationSchemeId } from './orchestration-scheme-ids.js';

describe('Fusion executor session selection', () => {
  it('round-trips qualified model IDs without registering a scheme', () => {
    const model = { providerId: 'MyProvider', modelId: 'org/model:v2' };
    const pin = fusionExecutorSelection(model)!;
    expect(isValidOrchestrationSchemeId(pin)).toBe(false);
    expect(parseFusionExecutorSelection(pin)).toEqual(model);
    expect(parseFusionExecutorSelection('fusion')).toBeUndefined();
  });

  it('bounds the token and rejects malformed or ambiguous selectors', () => {
    expect(fusionExecutorSelection({ providerId: 'a', modelId: 'x'.repeat(249) })).toBeUndefined();
    expect(fusionExecutorSelection({ providerId: 'a', modelId: 'b\n' })).toBeUndefined();
    expect(() => parseFusionExecutorSelection('fusion:executor:%')).toThrow(/invalid/i);
    expect(() => parseFusionExecutorSelection('fusion:executor:%5b%22a%22%2c%22b%22%5d')).toThrow(/invalid/i);
  });
});
