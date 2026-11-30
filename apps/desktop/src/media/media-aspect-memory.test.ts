// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearMediaAspectsForTests,
  readRememberedMediaAspect,
  rememberMediaAspect,
  subscribeMediaAspect,
} from './media-aspect-memory';

describe('media-aspect-memory subscriptions', () => {
  afterEach(() => {
    clearMediaAspectsForTests();
  });

  it('reads remembered aspect by id and notifies subscribers only on changes', () => {
    clearMediaAspectsForTests();
    expect(readRememberedMediaAspect('img-1')).toBeNull();

    const listener = vi.fn();
    const unsubscribe = subscribeMediaAspect(listener);

    rememberMediaAspect('img-1', 800, 1200);
    expect(readRememberedMediaAspect('img-1')).toEqual({ width: 800, height: 1200 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('img-1', { width: 800, height: 1200 });

    // Equivalent aspect ratio (1600x2400 == 800x1200) does not re-notify.
    rememberMediaAspect('img-1', 1600, 2400);
    expect(listener).toHaveBeenCalledTimes(1);

    // Different aspect ratio notifies again.
    rememberMediaAspect('img-1', 1200, 900);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith('img-1', { width: 1200, height: 900 });

    unsubscribe();
    rememberMediaAspect('img-1', 1000, 1000);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
