// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostClient } from '../host/host-client';
import { createInitialContextTelemetryState } from '../context/context-telemetry-reducer';
import { makeContextSnapshot } from '../context/context-telemetry-test-fixtures';
import { useCompactionContextRecovery } from './use-compaction-context-recovery';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('bounded, session-scoped post-compaction recovery', () => {
  let root: Root;
  const dispatch = vi.fn();
  const gap = { boundary: 'compact:387000:65000', previousVersion: 3 };
  const request = vi.fn();
  const host = {
    request,
    getHostInstanceId: () => 'h1',
    supportsCommand: () => true,
  } as unknown as HostClient;
  const snapshot = makeContextSnapshot({ sessionId: 's1', revision: 7, contextVersion: 4 });
  function Harness({
    sessionId = 's1',
    waiting = true,
  }: {
    sessionId?: string;
    waiting?: boolean;
  }) {
    useCompactionContextRecovery(
      host,
      {
        ...createInitialContextTelemetryState(),
        selectedSessionId: sessionId,
        capabilitySupported: true,
        hostInstanceId: 'h1',
        compactionGap: waiting ? gap : undefined,
      },
      dispatch,
    );
    return null;
  }
  beforeEach(() => {
    vi.useFakeTimers();
    dispatch.mockReset();
    request.mockReset();
    root = createRoot(document.createElement('div'));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  it('uses a valid Host reply and cancels retries once the boundary has arrived', async () => {
    request.mockResolvedValue({ success: true, data: snapshot });
    act(() => root.render(<Harness />));
    await vi.advanceTimersByTimeAsync(250);
    expect(request).toHaveBeenCalledWith({ type: 'session/context-get', sessionId: 's1' });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'context-telemetry/snapshot',
      snapshot,
      source: 'hydrate',
    });
    act(() => root.render(<Harness waiting={false} />));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('ignores a late reply after switching sessions', async () => {
    let finish!: (reply: unknown) => void;
    request.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    act(() => root.render(<Harness />));
    await vi.advanceTimersByTimeAsync(250);
    act(() => root.render(<Harness sessionId="s2" waiting={false} />));
    finish({ success: true, data: snapshot });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(dispatch).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('stops after three tries and never fabricates a reading from a failure', async () => {
    request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ success: false });
    act(() => root.render(<Harness />));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(3);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
