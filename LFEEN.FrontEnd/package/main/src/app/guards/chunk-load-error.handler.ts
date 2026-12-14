import { ErrorHandler, Injectable, NgZone } from '@angular/core';
import { ChunkLoadRecoveryService } from './chunk-load-recovery.service';
import { isChunkLoadError } from './chunk-load-recovery.util';

// After a new deploy, browsers/proxies that still hold an old index.html
// reference lazy-loaded chunk files that no longer exist on the server.
// This reloads the page once to pick up the new build instead of leaving
// the user stuck on a broken navigation.
// A page's chunk failing during navigation is handled by ChunkLoadRecoveryService
// (reload to the requested page, then a retry message); this covers the other
// dynamic imports (e.g. highlight.js languages).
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

    if (isChunkLoadErr && !sessionStorage.getItem(RELOAD_FLAG_KEY)) {
      sessionStorage.setItem(RELOAD_FLAG_KEY, '1');
      this.zone.runOutsideAngular(() => window.location.reload());
      return;
    }

    console.error(error);
  }
}
