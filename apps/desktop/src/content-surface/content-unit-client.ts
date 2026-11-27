/**
 * Typed frontend controller for the native `content_surface` child-WebView
 * authority: mounts, syncs bounds via ResizeObserver, pushes protection &
 * versioned checkpoints, executes release/recreate with joint receipts, and
 * listens for unexpected WebContent termination notices to auto-recover.
 */
import type {
  ContentUnitBounds,
  ContentUnitCheckpoint,
  ContentUnitNativeSnapshot,
  ContentUnitProtectionReason,
  ContentUnitRestoreReceipt,
  ContentUnitTeardownReceipt,
  ContentUnitTerminationNotice,
} from '@piwin/contracts';
import { isValidContentUnitBounds } from '@piwin/contracts';
import { saveContentUnitCheckpoint } from './content-unit-checkpoint.js';

export const EVENT_CONTENT_UNIT_TERMINATED = 'desktop:content-unit-terminated';

export type ContentUnitMountResult = {
  label: string;
  generation: number;
  webviewCreatedAtMs: number;
  pid: number | null;
  startClock: string | null;
  footprintBytes: number | null;
};

export type ContentUnitFocusResult = {
  targetLabel: string;
  focused: boolean;
  focusInfo: {
    timestampMs: number;
    webviews: Array<{
      label: string;
      isFirstResponder: boolean;
      responderClass?: string;
      acceptsFirstResponder?: boolean;
      accessibilityElement?: boolean;
    }>;
  };
};

export type ContentUnitInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
export type ContentUnitListen = <T>(
  event: string,
  handler: (payload: T) => void,
) => Promise<() => void>;

async function defaultInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

async function defaultListen<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (ev) => handler(ev.payload));
}

export type ContentUnitClientDeps = {
  invoke?: ContentUnitInvoke;
  listen?: ContentUnitListen;
};

export function createContentUnitClient(deps: ContentUnitClientDeps = {}) {
  const call = deps.invoke ?? defaultInvoke;
  const subscribe = deps.listen ?? defaultListen;

  return {
    mount(url: string, bounds: ContentUnitBounds): Promise<ContentUnitMountResult> {
      if (!isValidContentUnitBounds(bounds)) {
        return Promise.reject(new Error('invalid content unit bounds'));
      }
      return call<ContentUnitMountResult>('content_unit_mount', { url, bounds });
    },

    setBounds(bounds: ContentUnitBounds): Promise<void> {
      if (!isValidContentUnitBounds(bounds)) {
        return Promise.reject(new Error('invalid content unit bounds'));
      }
      return call<void>('content_unit_set_bounds', { bounds });
    },

    setVisibility(visible: boolean): Promise<void> {
      return call<void>('content_unit_set_visibility', { visible });
    },

    focus(target: 'content' | 'shell' | string): Promise<ContentUnitFocusResult> {
      return call<ContentUnitFocusResult>('content_unit_focus', { target });
    },

    focusInfo(): Promise<ContentUnitFocusResult['focusInfo']> {
      return call<ContentUnitFocusResult['focusInfo']>('content_unit_focus_info');
    },

    updateProtection(
      reasons: readonly ContentUnitProtectionReason[],
    ): Promise<ContentUnitNativeSnapshot> {
      return call<ContentUnitNativeSnapshot>('content_unit_update_protection', {
        reasons: [...reasons],
      });
    },

    async commitCheckpoint(
      checkpoint: ContentUnitCheckpoint,
    ): Promise<ContentUnitNativeSnapshot> {
      if (!saveContentUnitCheckpoint(checkpoint)) {
        throw new Error('failed to persist content unit checkpoint locally');
      }
      return call<ContentUnitNativeSnapshot>('content_unit_commit_checkpoint', {
        checkpointId: checkpoint.checkpointId,
      });
    },

    release(args: {
      generation: number;
      checkpointId: string;
      manual?: boolean;
    }): Promise<ContentUnitTeardownReceipt> {
      return call<ContentUnitTeardownReceipt>('content_unit_release', {
        generation: args.generation,
        checkpointId: args.checkpointId,
        manual: args.manual === true,
      });
    },

    recreate(url: string, bounds?: ContentUnitBounds): Promise<ContentUnitMountResult> {
      return call<ContentUnitMountResult>('content_unit_recreate', {
        url,
        ...(bounds === undefined ? {} : { bounds }),
      });
    },

    reportRestore(receipt: ContentUnitRestoreReceipt): Promise<ContentUnitNativeSnapshot> {
      return call<ContentUnitNativeSnapshot>('content_unit_report_restore', { receipt });
    },

    snapshot(): Promise<ContentUnitNativeSnapshot> {
      return call<ContentUnitNativeSnapshot>('content_unit_snapshot');
    },

    onTerminated(handler: (notice: ContentUnitTerminationNotice) => void): Promise<() => void> {
      return subscribe<ContentUnitTerminationNotice>(EVENT_CONTENT_UNIT_TERMINATED, handler);
    },
  };
}

export type ContentUnitClient = ReturnType<typeof createContentUnitClient>;

/**
 * Observe a DOM slot container and mirror its bounding box to the native child
 * WebView whenever layout or window size changes.
 */
export function bindContentSurfaceSlotBounds(
  slotElement: HTMLElement,
  onBounds: (bounds: ContentUnitBounds) => void,
): () => void {
  let lastKey = '';
  const emit = () => {
    const rect = slotElement.getBoundingClientRect();
    const bounds: ContentUnitBounds = {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    };
    if (!isValidContentUnitBounds(bounds)) return;
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
    if (key === lastKey) return;
    lastKey = key;
    onBounds(bounds);
  };

  emit();
  const observer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => emit());
  observer?.observe(slotElement);
  window.addEventListener('resize', emit);

  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', emit);
  };
}
