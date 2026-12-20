import { Injectable, NgZone, inject, signal } from '@angular/core';
import { NavigationError } from '@angular/router';
import {
  CHUNK_RETRY_KEY,
  ChunkRetry,
  chunkRecoveryAction,
  isChunkLoadError,
  parseChunkRetry,
  unwrapError,
} from './chunk-load-recovery.util';

/**
 * A page's lazy chunk failed to load (a new deploy removed the old files, or the network
 * dropped). The router then puts the browser URL back to the previous page — '#/' on a
 * direct link — so a plain reload lost the requested page and, from '#/', its language too
 * (BUG-4035 / BUG-3912). Here we reload to the page that was asked for, and if it fails
 * again we keep its URL and show a "couldn't load" message with a retry button.
 *
 * Deliberately injects nothing from the router: ChunkLoadErrorHandler (the app's
 * ErrorHandler) depends on this service.
 */
@Injectable({ providedIn: 'root' })
export class ChunkLoadRecoveryService {
  private readonly zone = inject(NgZone);
  private readonly handled = new WeakSet<object>();

  /** The page that could not be loaded; set while the message is shown. */
  readonly failedUrl = signal<string | null>(null);

  /** Browser connectivity, for the message's "no internet" note. */
  readonly offline = signal(typeof navigator !== 'undefined' && !navigator.onLine);

  /** The message came from a failure while offline: retry by itself once back online. */
  private failedOffline = false;

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('offline', () => this.zone.run(() => this.offline.set(true)));
    window.addEventListener('online', () =>
      this.zone.run(() => {
        this.offline.set(false);
        if (this.failedOffline && this.failedUrl()) this.retry();
      })
    );
  }

  /** Called from the router's navigation error handler (app.config.ts). */
  handleNavigationError(event: NavigationError): void {
    if (!isChunkLoadError(event.error)) return;
    this.markHandled(event.error);

    const url = event.url;
    // Offline a reload would only land on the browser's own error page (BUG-4519).
    const online = navigator.onLine;
    const action = chunkRecoveryAction(url, this.readRetry(), Date.now(), online);

    // The router restores the previous URL right after this handler returns (when it
    // emits NavigationError), so act on the next task, once it is done.
    setTimeout(() => {
      // Without storage a reload couldn't tell it already retried, so it could loop.
      if (action === 'reload' && this.writeRetry({ url, at: Date.now() })) {
        this.reloadAt(url);
      } else {
        this.setBrowserUrl(url);
        this.failedOffline = !online;
        this.zone.run(() => {
          this.offline.set(!online);
          this.failedUrl.set(url);
        });
      }
    });
  }

  /** True for a chunk error already taken care of here, so ErrorHandler leaves it alone. */
  isHandled(error: unknown): boolean {
    const inner = unwrapError(error);
    return [error, inner].some((e) => typeof e === 'object' && e !== null && this.handled.has(e));
  }

  /** A navigation finished: the app loads pages again, so forget the last retry. */
  navigationSucceeded(): void {
    this.clearRetry();
    this.failedOffline = false;
    this.failedUrl.set(null);
  }

  /**
   * "Retry": one more full reload of the page. A failure right after shows the message again.
   * Offline it waits instead (the message says so) and retries once the connection is back.
   */
  retry(): void {
    const url = this.failedUrl();
    if (!url) return;
    if (!navigator.onLine) {
      this.offline.set(true);
      this.failedOffline = true;
      return;
    }
    this.writeRetry({ url, at: Date.now() });
    this.reloadAt(url);
  }

  /** "Close": back to the page that is still on screen, at its own URL. */
  dismiss(currentUrl: string): void {
    this.failedOffline = false;
    this.failedUrl.set(null);
    this.setBrowserUrl(currentUrl);
  }

  private markHandled(error: unknown): void {
    if (typeof error === 'object' && error !== null) this.handled.add(error);
  }

  private reloadAt(url: string): void {
    this.setBrowserUrl(url);
    window.location.reload();
  }

  private setBrowserUrl(url: string): void {
    window.history.replaceState(window.history.state, '', '#' + url);
  }

  private readRetry(): ChunkRetry | null {
    try {
      return parseChunkRetry(sessionStorage.getItem(CHUNK_RETRY_KEY));
    } catch {
      return null;
    }
  }

  private writeRetry(retry: ChunkRetry): boolean {
    try {
      sessionStorage.setItem(CHUNK_RETRY_KEY, JSON.stringify(retry));
      return true;
    } catch {
      return false;
    }
  }

  private clearRetry(): void {
    try {
      sessionStorage.removeItem(CHUNK_RETRY_KEY);
    } catch {
      // ignore
    }
  }
}
