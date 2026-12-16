import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type MutableRefObject,
  type RefObject,
} from 'react';
import type { TranscriptReadingAnchorRestorer } from './transcript-reading-anchor.js';

export type TranscriptMessageScroller = (messageId: string) => boolean;
export type TranscriptOlderResidentRevealer = () => boolean;

export type TranscriptScrollPort = {
  sessionId: string | null;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  /** Reactive mount notification; a ref assignment alone does not rerender consumers. */
  scrollElement: HTMLDivElement | null;
  registerMessageScroller: (scroller: TranscriptMessageScroller) => () => void;
  /** The virtualized list restores a paging anchor, mounting its row if needed. */
  registerReadingAnchorRestorer: (restorer: TranscriptReadingAnchorRestorer) => () => void;
  /** Settle a local prepend even if it just changed the list to virtual mode. */
  restoreReadingAnchor: TranscriptReadingAnchorRestorer;
  /** Bounded live-tail list reveals folded resident turns before Host paging runs. */
  registerOlderResidentRevealer: (revealer: TranscriptOlderResidentRevealer) => () => void;
  revealOlderResidentTurns: () => boolean;
  scrollToMessage: TranscriptMessageScroller;
  /** True while the viewport is pinned to the live tail. */
  isFollowingTail: () => boolean;
  /** Stop follow-tail before a history jump so ResizeObserver sticks cannot yank back. */
  detachFromTail: () => void;
  /** Mark the next scroll event as layout-owned (virtualizer size compensation). */
  beginProgrammaticScroll: () => void;
  /**
   * Nested content grew (e.g. Artifact iframe height bridge). Re-stick to the
   * live tail when follow-tail is active — without waiting for App-level
   * activitySignal re-renders.
   */
  notifyContentGrew: () => void;
  /**
   * User opened or closed a local fold. Skip follow-tail sticks for the same
   * two-frame window that pin-to-end uses, so remasure cannot yank the
   * viewport off the row they just clicked.
   */
  beginLocalFoldLayout: () => void;
  /**
   * A deliberate jump (history tick) is about to move the reader. Call once,
   * before the first scroll, so a reading-position restore still in flight
   * cannot pull the viewport back.
   */
  beginDeliberateJump: () => void;
};

/** Read pins are separate so detaching does not replace the scroll port and cancel paging. */
export const TranscriptReadingSegmentsContext = createContext<ReadonlySet<string> | null>(null);

const TranscriptScrollContext = createContext<TranscriptScrollPort | null>(null);

export function TranscriptScrollProvider(props: {
  sessionId: string | null;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  /** Optional stick callback from useTranscriptScroll. */
  notifyContentGrew?: () => void;
  detachFromTail?: () => void;
  isFollowingTail?: () => boolean;
  beginProgrammaticScroll?: () => void;
  beginLocalFoldLayout?: () => void;
  beginDeliberateJump?: () => void;
  /** Owner-held slot for the list's anchor restorer (history paging lives above this provider). */
  readingAnchorRestorerRef?: MutableRefObject<TranscriptReadingAnchorRestorer | null>;
  /** Owner-held slot for revealing locally folded resident turns before Host paging. */
  olderResidentRevealerRef?: MutableRefObject<TranscriptOlderResidentRevealer | null>;
  children: ReactNode;
}): ReactElement {
  const [scrollElement, setScrollElement] = useState(props.scrollElementRef.current);
  useLayoutEffect(() => {
    // The scroll root's ref attaches after its children's layout effects.
    // Publish it before paint so a cold-mounted virtualizer can subscribe and
    // measure without relying on a later resize, activity update, or timer.
    setScrollElement(props.scrollElementRef.current);
  }, [props.scrollElementRef]);
  const messageScrollerRef = useRef<TranscriptMessageScroller | null>(null);
  const localOlderRevealerRef = useRef<TranscriptOlderResidentRevealer | null>(null);
  const notifyContentGrewRef = useRef(props.notifyContentGrew);
  notifyContentGrewRef.current = props.notifyContentGrew;
  const detachFromTailRef = useRef(props.detachFromTail);
  detachFromTailRef.current = props.detachFromTail;
  const isFollowingTailRef = useRef(props.isFollowingTail);
  isFollowingTailRef.current = props.isFollowingTail;
  const beginProgrammaticScrollRef = useRef(props.beginProgrammaticScroll);
  beginProgrammaticScrollRef.current = props.beginProgrammaticScroll;
  const beginLocalFoldLayoutRef = useRef(props.beginLocalFoldLayout);
  beginLocalFoldLayoutRef.current = props.beginLocalFoldLayout;
  const beginDeliberateJumpRef = useRef(props.beginDeliberateJump);
  beginDeliberateJumpRef.current = props.beginDeliberateJump;

  const registerMessageScroller = useCallback((scroller: TranscriptMessageScroller) => {
    messageScrollerRef.current = scroller;
    return () => {
      if (messageScrollerRef.current === scroller) {
        messageScrollerRef.current = null;
      }
    };
  }, []);

  const localRestorerRef = useRef<TranscriptReadingAnchorRestorer | null>(null);
  const readingAnchorRestorerRef = props.readingAnchorRestorerRef ?? localRestorerRef;
  const restoreReadingAnchor = useCallback<TranscriptReadingAnchorRestorer>(
    (anchor) => readingAnchorRestorerRef.current?.(anchor) ?? false,
    [readingAnchorRestorerRef],
  );
  const registerReadingAnchorRestorer = useCallback(
    (restorer: TranscriptReadingAnchorRestorer) => {
      readingAnchorRestorerRef.current = restorer;
      return () => {
        if (readingAnchorRestorerRef.current === restorer) {
          readingAnchorRestorerRef.current = null;
        }
      };
    },
    [readingAnchorRestorerRef],
  );
  const olderResidentRevealerRef = props.olderResidentRevealerRef;
  const registerOlderResidentRevealer = useCallback(
    (revealer: TranscriptOlderResidentRevealer) => {
      localOlderRevealerRef.current = revealer;
      if (olderResidentRevealerRef) {
        olderResidentRevealerRef.current = revealer;
      }
      return () => {
        if (localOlderRevealerRef.current === revealer) {
          localOlderRevealerRef.current = null;
        }
        if (olderResidentRevealerRef?.current === revealer) {
          olderResidentRevealerRef.current = null;
        }
      };
    },
    [olderResidentRevealerRef],
  );
  const revealOlderResidentTurns = useCallback((): boolean => {
    return (olderResidentRevealerRef?.current ?? localOlderRevealerRef.current)?.() ?? false;
  }, [olderResidentRevealerRef]);

  const detachFromTail = useCallback((): void => {
    detachFromTailRef.current?.();
  }, []);

  const isFollowingTail = useCallback((): boolean => {
    return isFollowingTailRef.current?.() ?? true;
  }, []);

  const beginProgrammaticScroll = useCallback((): void => {
    beginProgrammaticScrollRef.current?.();
  }, []);

  const beginLocalFoldLayout = useCallback((): void => {
    beginLocalFoldLayoutRef.current?.();
  }, []);

  const beginDeliberateJump = useCallback((): void => {
    beginDeliberateJumpRef.current?.();
  }, []);

  const scrollToMessage = useCallback((messageId: string): boolean => {
    detachFromTailRef.current?.();
    return messageScrollerRef.current?.(messageId) ?? false;
  }, []);

  const notifyContentGrew = useCallback((): void => {
    notifyContentGrewRef.current?.();
  }, []);

  const value = useMemo<TranscriptScrollPort>(
    () => ({
      sessionId: props.sessionId,
      scrollElementRef: props.scrollElementRef,
      scrollElement,
      registerMessageScroller,
      registerReadingAnchorRestorer,
      restoreReadingAnchor,
      registerOlderResidentRevealer,
      revealOlderResidentTurns,
      scrollToMessage,
      isFollowingTail,
      detachFromTail,
      beginProgrammaticScroll,
      beginLocalFoldLayout,
      notifyContentGrew,
      beginDeliberateJump,
    }),
    [
      props.sessionId,
      props.scrollElementRef,
      scrollElement,
      registerMessageScroller,
      registerReadingAnchorRestorer,
      restoreReadingAnchor,
      registerOlderResidentRevealer,
      revealOlderResidentTurns,
      scrollToMessage,
      isFollowingTail,
      detachFromTail,
      beginProgrammaticScroll,
      beginLocalFoldLayout,
      notifyContentGrew,
      beginDeliberateJump,
    ],
  );

  return (
    <TranscriptScrollContext.Provider value={value}>
      {props.children}
    </TranscriptScrollContext.Provider>
  );
}

export function useTranscriptScrollPort(): TranscriptScrollPort | null {
  return useContext(TranscriptScrollContext);
}
