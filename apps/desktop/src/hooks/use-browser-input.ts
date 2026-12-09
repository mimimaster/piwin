/**
 * Pointer Events + IME bridge for the browser workbench (spec §4.4).
 *
 * pointerdown takes capture and sends mouse down; captured moves send move;
 * pointerup sends up and releases. Cancel, blur, unmount, or an agent lock
 * release any held buttons. Pick mode consumes the pointerup as pick-at and
 * never dispatches the same gesture to the page.
 *
 * `onClick` is only a fallback for surfaces that never fire pointer events.
 * A pointerdown on this image consumes the following click — WKWebView often
 * delivers that click well after 100ms, which used to send a second down+up
 * and open the same link twice.
 */
import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { BrowserInputEvent, BrowserTargetIdentity } from '@piwin/contracts';
import { viewportFromFilledDisplay } from '../browser/browser-workbench-pointer';

export type BrowserInputHost = {
  browserInput: (
    events: BrowserInputEvent[],
    target?: BrowserTargetIdentity,
  ) => Promise<unknown>;
  browserPickAt: (
    x: number,
    y: number,
    target?: BrowserTargetIdentity,
  ) => Promise<{ success: boolean }>;
};

export type UseBrowserInputOptions = {
  hostClient: BrowserInputHost;
  imgRef: { readonly current: HTMLElement | null };
  viewportWidth: number;
  viewportHeight: number;
  interactEnabled: boolean;
  pickMode: boolean;
  target?: BrowserTargetIdentity;
  onPickStart?: () => void;
  onPickFailed?: () => void;
  onPickSettled?: () => void;
};

function mouseButton(button: number): 'left' | 'middle' | 'right' {
  if (button === 1) return 'middle';
  if (button === 2) return 'right';
  return 'left';
}

export function useBrowserInput(options: UseBrowserInputOptions): {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onWheel: (event: { preventDefault: () => void; deltaX: number; deltaY: number; clientX: number; clientY: number }) => void;
  sendKeyEvents: (events: BrowserInputEvent[]) => void;
  releaseHeldButtons: () => void;
} {
  const pressedRef = useRef<{ button: 'left' | 'middle' | 'right'; x: number; y: number } | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const pointerHandledClickRef = useRef(false);
  const mountedRef = useRef(true);
  const moveInFlightRef = useRef(false);
  const queuedMoveRef = useRef<{
    event: { type: 'mouse'; action: 'move'; x: number; y: number };
    target?: BrowserTargetIdentity;
  } | null>(null);
  const wheelInFlightRef = useRef(false);
  const queuedWheelRef = useRef<{
    event: { type: 'mouse'; action: 'wheel'; x: number; y: number; deltaX: number; deltaY: number };
    target?: BrowserTargetIdentity;
  } | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const toViewport = useCallback(
    (event: { clientX: number; clientY: number }): { x: number; y: number } | null => {
      const img = options.imgRef.current;
      if (!img || options.viewportWidth === 0) return null;
      const rect = img.getBoundingClientRect();
      return viewportFromFilledDisplay({
        displayX: event.clientX - rect.left,
        displayY: event.clientY - rect.top,
        displayWidth: img.clientWidth,
        displayHeight: img.clientHeight,
        viewportWidth: options.viewportWidth,
        viewportHeight: options.viewportHeight,
      });
    },
    [options.imgRef, options.viewportWidth, options.viewportHeight],
  );

  const send = useCallback(
    (events: BrowserInputEvent[]): void => {
      const current = optionsRef.current;
      if (!current.interactEnabled || events.length === 0) return;
      void current.hostClient.browserInput(events, current.target);
    },
    [],
  );

  const flushQueuedMove = useCallback((): void => {
    if (!mountedRef.current || moveInFlightRef.current) return;
    const next = queuedMoveRef.current;
    if (next === null) return;
    queuedMoveRef.current = null;
    const current = optionsRef.current;
    if (!current.interactEnabled) return;
    moveInFlightRef.current = true;
    void Promise.resolve(current.hostClient.browserInput([next.event], next.target))
      .catch(() => undefined)
      .finally(() => {
        moveInFlightRef.current = false;
        flushQueuedMove();
      });
  }, []);

  const enqueueMove = useCallback(
    (x: number, y: number): void => {
      const current = optionsRef.current;
      if (!current.interactEnabled) return;
      queuedMoveRef.current = {
        event: { type: 'mouse', action: 'move', x, y },
        ...(current.target === undefined ? {} : { target: current.target }),
      };
      flushQueuedMove();
    },
    [flushQueuedMove],
  );

  const flushQueuedWheel = useCallback((): void => {
    if (!mountedRef.current || wheelInFlightRef.current) return;
    const next = queuedWheelRef.current;
    if (next === null) return;
    queuedWheelRef.current = null;
    const current = optionsRef.current;
    if (!current.interactEnabled) return;
    wheelInFlightRef.current = true;
    void Promise.resolve(current.hostClient.browserInput([next.event], next.target))
      .catch(() => undefined)
      .finally(() => {
        wheelInFlightRef.current = false;
        flushQueuedWheel();
      });
  }, []);

  const enqueueWheel = useCallback(
    (x: number, y: number, deltaX: number, deltaY: number): void => {
      const current = optionsRef.current;
      if (!current.interactEnabled) return;
      const existing = queuedWheelRef.current;
      queuedWheelRef.current = {
        event: {
          type: 'mouse',
          action: 'wheel',
          x,
          y,
          deltaX: (existing?.event.deltaX ?? 0) + deltaX,
          deltaY: (existing?.event.deltaY ?? 0) + deltaY,
        },
        ...(current.target === undefined ? {} : { target: current.target }),
      };
      flushQueuedWheel();
    },
    [flushQueuedWheel],
  );

  const releaseHeldButtons = useCallback((): void => {
    const pressed = pressedRef.current;
    pressedRef.current = null;
    if (pressed === null) return;
    send([
      {
        type: 'mouse',
        action: 'up',
        x: pressed.x,
        y: pressed.y,
        button: pressed.button,
      },
    ]);
  }, [send]);

  useEffect(() => {
    mountedRef.current = true;
    const onBlur = (): void => releaseHeldButtons();
    window.addEventListener('blur', onBlur);
    return () => {
      mountedRef.current = false;
      queuedMoveRef.current = null;
      queuedWheelRef.current = null;
      window.removeEventListener('blur', onBlur);
      releaseHeldButtons();
    };
  }, [releaseHeldButtons]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      pointerHandledClickRef.current = true;
      queuedMoveRef.current = null;
      if (options.pickMode) return;
      if (!options.interactEnabled) return;
      const point = toViewport(event);
      if (!point) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const button = mouseButton(event.button);
      const clickCount = event.detail > 1 ? event.detail : 1;
      pressedRef.current = { button, x: point.x, y: point.y };
      lastPointRef.current = point;
      send([
        {
          type: 'mouse',
          action: 'down',
          x: point.x,
          y: point.y,
          button,
          ...(clickCount > 1 ? { clickCount } : {}),
        },
      ]);
    },
    [options.interactEnabled, options.pickMode, send, toViewport],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      if (options.pickMode || !options.interactEnabled) return;
      const point = toViewport(event);
      if (!point) return;
      lastPointRef.current = point;
      if (pressedRef.current !== null) {
        pressedRef.current = { ...pressedRef.current, x: point.x, y: point.y };
      }
      enqueueMove(point.x, point.y);
    },
    [enqueueMove, options.interactEnabled, options.pickMode, toViewport],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      queuedMoveRef.current = null;
      const point = toViewport(event) ?? lastPointRef.current;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (options.pickMode) {
        if (!point) return;
        options.onPickStart?.();
        void options.hostClient
          .browserPickAt(point.x, point.y, options.target)
          .then((response) => {
            if (!response.success) options.onPickFailed?.();
          })
          .catch(() => options.onPickFailed?.())
          .finally(() => options.onPickSettled?.());
        return;
      }
      if (!options.interactEnabled || pressedRef.current === null) return;
      const button = pressedRef.current.button;
      pressedRef.current = null;
      if (!point) return;
      const clickCount = event.detail > 1 ? event.detail : 1;
      send([
        {
          type: 'mouse',
          action: 'up',
          x: point.x,
          y: point.y,
          button,
          ...(clickCount > 1 ? { clickCount } : {}),
        },
      ]);
    },
    [options, send, toViewport],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      pointerHandledClickRef.current = false;
      queuedMoveRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      releaseHeldButtons();
    },
    [releaseHeldButtons],
  );

  const onWheel = useCallback(
    (event: {
      preventDefault: () => void;
      deltaX: number;
      deltaY: number;
      clientX: number;
      clientY: number;
    }): void => {
      if (!options.interactEnabled || options.pickMode) return;
      event.preventDefault();
      const point = toViewport(event);
      if (!point) return;
      enqueueWheel(point.x, point.y, event.deltaX, event.deltaY);
    },
    [enqueueWheel, options.interactEnabled, options.pickMode, toViewport],
  );

  const onClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>): void => {
      if (pointerHandledClickRef.current) {
        pointerHandledClickRef.current = false;
        return;
      }
      const point = toViewport(event);
      if (!point) return;
      if (options.pickMode) {
        options.onPickStart?.();
        void options.hostClient
          .browserPickAt(point.x, point.y, options.target)
          .then((response) => {
            if (!response.success) options.onPickFailed?.();
          })
          .catch(() => options.onPickFailed?.())
          .finally(() => options.onPickSettled?.());
        return;
      }
      if (!options.interactEnabled) return;
      const button = mouseButton(event.button);
      const clickCount = event.detail > 1 ? event.detail : 1;
      send([
        {
          type: 'mouse',
          action: 'down',
          x: point.x,
          y: point.y,
          button,
          ...(clickCount > 1 ? { clickCount } : {}),
        },
        {
          type: 'mouse',
          action: 'up',
          x: point.x,
          y: point.y,
          button,
          ...(clickCount > 1 ? { clickCount } : {}),
        },
      ]);
    },
    [options, send, toViewport],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onClick,
    onWheel,
    sendKeyEvents: send,
    releaseHeldButtons,
  };
}
