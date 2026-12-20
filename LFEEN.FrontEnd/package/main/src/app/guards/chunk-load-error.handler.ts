import { ErrorHandler, Injectable, NgZone } from '@angular/core';
import { ChunkLoadRecoveryService } from './chunk-load-recovery.service';
import { canReloadForChunkError, isChunkLoadError, parseReloadAt } from './chunk-load-recovery.util';

// After a new deploy, browsers/proxies that still hold an old index.html
// reference lazy-loaded chunk files that no longer exist on the server.
// This reloads the page once to pick up the new build instead of leaving
// the user stuck on a broken navigation.
// A page's chunk failing during navigation is handled by ChunkLoadRecoveryService
// (reload to the requested page, then a retry message); this covers the other
// dynamic imports (e.g. highlight.js languages, the two-step verification dialogs).
// Stores the time of the last reload: one reload per retry window, so a chunk that keeps
// failing doesn't reload on every click, and none offline (BUG-4519).
const RELOAD_FLAG_KEY = 'chunk-load-error-reloaded';

@Injectable()
export class ChunkLoadErrorHandler implements ErrorHandler {
  constructor(private zone: NgZone, private recovery: ChunkLoadRecoveryService) {}

  handleError(error: unknown): void {
    const isChunkLoadErr = isChunkLoadError(error);

    if (isChunkLoadErr && this.recovery.isHandled(error)) {
      console.warn('Page chunk failed to load; recovering.', error);
      return;
    }

    if (isChunkLoadErr) {
      if (!navigator.onLine) {
        // Reloading now would leave the app for the browser's offline page; the page on
        // screen still works, so keep it.
        console.warn('Chunk failed to load while offline; not reloading.', error);
        return;
      }
      if (canReloadForChunkError(this.readReloadAt(), Date.now(), true) && this.writeReloadAt(Date.now())) {
        this.zone.runOutsideAngular(() => window.location.reload());
        return;
      }
    }

    console.error(error);
  }

  private readReloadAt(): number | null {
    try {
      return parseReloadAt(sessionStorage.getItem(RELOAD_FLAG_KEY));
    } catch {
      return null;
    }
  }

  /** Without storage a reload couldn't tell it already happened, so it could loop. */
  private writeReloadAt(at: number): boolean {
    try {
      sessionStorage.setItem(RELOAD_FLAG_KEY, String(at));
      return true;
    } catch {
      return false;
    }
  }
}
