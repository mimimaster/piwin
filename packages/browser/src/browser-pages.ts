/**
 * Stable page identity, tab list/select, popup reporting, and dialog timeout.
 * Popups are registered, never silently adopted as the active page.
 */
import type { BrowserContext, Dialog, Page } from 'playwright-core';
import type { BrowserDialogInfo, BrowserPageKind, BrowserTabInfo } from '@piwin/contracts';
import { BrowserSessionError, BrowserStaleTargetError } from './browser-errors.js';

const DEFAULT_DIALOG_TIMEOUT_MS = 8_000;
// Metadata must not stall the serial Agent queue behind a modal dialog or
// a renderer with a blocked main thread. This is not an action timeout.
const TAB_TITLE_BUDGET_MS = 150;

export type { BrowserDialogInfo, BrowserPageKind, BrowserTabInfo };

type PageEntry = {
  pageId: string;
  page: Page;
  kind: BrowserPageKind;
};

export type BrowserPageRegistry = {
  has(page: Page): boolean;
  bind(page: Page, kind: BrowserPageKind): PageEntry;
  unbind(page: Page): PageEntry | undefined;
  get(pageId: string): PageEntry | undefined;
  entryFor(page: Page): PageEntry | undefined;
  invalidateTitle(page: Page): void;
  list(activePageId: string | undefined): Promise<BrowserTabInfo[]>;
  attachPopupListener(
    context: BrowserContext,
    onPage: (page: Page, kind: BrowserPageKind) => void,
  ): void;
  beginOwnedPage(): void;
  endOwnedPage(): void;
  attachDialog(page: Page, pageId: string): void;
  pendingDialog(): BrowserDialogInfo | undefined;
  handleDialog(action: 'accept' | 'dismiss', promptText?: string): Promise<BrowserDialogInfo>;
  clear(): void;
};

export function createBrowserPageRegistry(options: {
  allocatePageId: () => string;
  dialogTimeoutMs?: number;
  onDialogChange?: () => void;
}): BrowserPageRegistry {
  const byPage = new Map<Page, PageEntry>();
  const byId = new Map<string, PageEntry>();
  const dialogTimeoutMs = options.dialogTimeoutMs ?? DEFAULT_DIALOG_TIMEOUT_MS;
  let expectOwnedPage = 0;
  let pending:
    | {
        pageId: string;
        type: string;
        message: string;
        defaultValue?: string;
        dialog: Dialog;
        timedOut: boolean;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const popupContexts = new WeakSet<BrowserContext>();

  function bind(page: Page, kind: BrowserPageKind): PageEntry {
    const existing = byPage.get(page);
    if (existing !== undefined) {
      existing.kind = kind;
      return existing;
    }
    const entry: PageEntry = { pageId: options.allocatePageId(), page, kind };
    byPage.set(page, entry);
    byId.set(entry.pageId, entry);
    return entry;
  }

  function unbind(page: Page): PageEntry | undefined {
    const entry = byPage.get(page);
    if (entry === undefined) return undefined;
    byPage.delete(page);
    byId.delete(entry.pageId);
    return entry;
  }

  // One outstanding Playwright call per live document, shared by simultaneous
  // select/list/state requests. A timed-out call cannot overwrite a new tab.
  type TitleRecord = { url: string; title: string; reading?: Promise<string> };
  const titles = new WeakMap<Page, TitleRecord>();

  async function readTitle(entry: PageEntry, url: string): Promise<string> {
    const cached = titles.get(entry.page);
    const record: TitleRecord = cached?.url === url ? cached : { url, title: '' };
    titles.set(entry.page, record);
    if (pending?.pageId === entry.pageId && !pending.timedOut) return record.title;
    if (!record.reading) {
      record.reading = Promise.resolve()
        .then(() => entry.page.title())
        .then((title) => {
          record.title = title;
          return title;
        }, () => record.title)
        .finally(() => { delete record.reading; });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        record.reading,
        new Promise<string>((resolve) => {
          timer = setTimeout(() => resolve(record.title), TAB_TITLE_BUDGET_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function describeTab(entry: PageEntry, activePageId?: string): Promise<BrowserTabInfo | undefined> {
    try {
      if (entry.page.isClosed?.()) return undefined;
      const url = await Promise.resolve(entry.page.url());
      const title = await readTitle(entry, url);
      if (byId.get(entry.pageId) !== entry || entry.page.isClosed?.()) return undefined;
      return { pageId: entry.pageId, url, title, kind: entry.kind, active: entry.pageId === activePageId };
    } catch {
      // A page closing during metadata collection must not drop its siblings.
      return undefined;
    }
  }

  function clearPending(dismiss = false): void {
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    const dialog = pending.dialog;
    pending = undefined;
    if (dismiss) {
      void dialog.dismiss().catch(() => undefined);
    }
  }

  return {
    has(page) {
      return byPage.has(page);
    },
    bind,
    unbind,
    get(pageId) {
      return byId.get(pageId);
    },
    entryFor(page) {
      return byPage.get(page);
    },
    invalidateTitle(page) {
      titles.delete(page);
    },
    async list(activePageId) {
      const tabs = await Promise.all(Array.from(byId.values(), (entry) => describeTab(entry, activePageId)));
      return tabs.filter((tab): tab is BrowserTabInfo => tab !== undefined);
    },
    attachPopupListener(context, onPage) {
      if (popupContexts.has(context)) return;
      popupContexts.add(context);
      context.on('page', (page) => {
        if (byPage.has(page)) return;
        const kind: BrowserPageKind = expectOwnedPage > 0 ? 'page' : 'popup';
        onPage(page, kind);
      });
    },
    beginOwnedPage() {
      expectOwnedPage += 1;
    },
    endOwnedPage() {
      expectOwnedPage = Math.max(0, expectOwnedPage - 1);
    },
    attachDialog(page, pageId) {
      page.on('dialog', (dialog) => {
        if (pending !== undefined && !pending.timedOut) {
          void dialog.dismiss().catch(() => undefined);
          return;
        }
        const info = {
          pageId,
          type: dialog.type(),
          message: dialog.message(),
          defaultValue: dialog.defaultValue(),
          dialog,
          timedOut: false,
          timer: setTimeout(() => {
            if (pending === undefined || pending.dialog !== dialog) return;
            pending.timedOut = true;
            void dialog.dismiss().catch(() => undefined);
            options.onDialogChange?.();
          }, dialogTimeoutMs),
        };
        pending = info;
        options.onDialogChange?.();
      });
    },
    pendingDialog() {
      if (pending === undefined) return undefined;
      return {
        pageId: pending.pageId,
        type: pending.type,
        message: pending.message,
        ...(pending.defaultValue !== undefined && pending.defaultValue !== ''
          ? { defaultValue: pending.defaultValue }
          : {}),
        timedOut: pending.timedOut,
      };
    },
    async handleDialog(action, promptText) {
      const current = pending;
      if (current === undefined) {
        throw new BrowserSessionError('no pending dialog');
      }
      if (current.timedOut) {
        pending = undefined;
        throw new BrowserSessionError('dialog timed out');
      }
      clearTimeout(current.timer);
      pending = undefined;
      if (action === 'accept') {
        await current.dialog.accept(promptText);
      } else {
        await current.dialog.dismiss();
      }
      options.onDialogChange?.();
      return {
        pageId: current.pageId,
        type: current.type,
        message: current.message,
        timedOut: false,
      };
    },
    clear() {
      clearPending(true);
      byPage.clear();
      byId.clear();
    },
  };
}

export function requireTab(registry: BrowserPageRegistry, pageId: string): PageEntry {
  const entry = registry.get(pageId);
  if (entry === undefined) {
    throw new BrowserStaleTargetError('unknown pageId', { pageStateLost: false });
  }
  if (typeof entry.page.isClosed === 'function' && entry.page.isClosed()) {
    throw new BrowserStaleTargetError('page is closed', { pageStateLost: true });
  }
  return entry;
}
