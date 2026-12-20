import {
  CHUNK_RETRY_WINDOW_MS,
  canReloadForChunkError,
  chunkRecoveryAction,
  isChunkLoadError,
  parseChunkRetry,
  parseReloadAt,
} from './chunk-load-recovery.util';

describe('chunk-load-recovery.util (BUG-4035)', () => {
  it('recognises chunk load errors from each browser, also when Zone wraps them', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-G7YNWGYJ.js'))).toBeTrue();
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBeTrue();
    expect(isChunkLoadError(new Error('ChunkLoadError: Loading chunk 12 failed'))).toBeTrue();
    const wrapped = Object.assign(new Error('Uncaught (in promise): x'), {
      rejection: new TypeError('Failed to fetch dynamically imported module: a.js'),
    });
    expect(isChunkLoadError(wrapped)).toBeTrue();
  });

  it('ignores other errors', () => {
    expect(isChunkLoadError(new Error('Http failure response for /api: 500'))).toBeFalse();
    expect(isChunkLoadError(null)).toBeFalse();
    expect(isChunkLoadError({})).toBeFalse();
  });

  it('reloads to the page on its first failure', () => {
    expect(chunkRecoveryAction('/ar/d3/bookings', null, 1000)).toBe('reload');
  });

  it('shows the error when the same page fails again right after its reload', () => {
    const last = { url: '/ar/d3/bookings', at: 1000 };
    expect(chunkRecoveryAction('/ar/d3/bookings', last, 1000 + 5000)).toBe('show-error');
  });

  it('reloads again for another page or after the retry window', () => {
    const last = { url: '/ar/d3/bookings', at: 1000 };
    expect(chunkRecoveryAction('/ar/d3/users', last, 2000)).toBe('reload');
    expect(chunkRecoveryAction('/ar/d3/bookings', last, 1000 + CHUNK_RETRY_WINDOW_MS)).toBe('reload');
  });

  it('never reloads offline, even on the first failure (BUG-4519)', () => {
    expect(chunkRecoveryAction('/ar/d3/settlements', null, 1000, false)).toBe('show-error');
    const other = { url: '/ar/d3/users', at: 1000 };
    expect(chunkRecoveryAction('/ar/d3/settlements', other, 2000, false)).toBe('show-error');
    expect(chunkRecoveryAction('/ar/d3/settlements', null, 1000, true)).toBe('reload');
  });

  it('ErrorHandler reloads once per window and never offline (BUG-4519)', () => {
    expect(canReloadForChunkError(null, 1000, true)).toBeTrue();
    expect(canReloadForChunkError(null, 1000, false)).toBeFalse();
    expect(canReloadForChunkError(1000, 1000 + 5000, true)).toBeFalse();
    expect(canReloadForChunkError(1000, 1000 + CHUNK_RETRY_WINDOW_MS, true)).toBeTrue();
    // The '1' an older build stored reads as long ago.
    expect(canReloadForChunkError(parseReloadAt('1'), Date.now(), true)).toBeTrue();
    expect(parseReloadAt(null)).toBeNull();
    expect(parseReloadAt('x')).toBeNull();
  });

  it('reads only a valid stored retry', () => {
    expect(parseChunkRetry(JSON.stringify({ url: '/ar/d3/bookings', at: 5 }))).toEqual({ url: '/ar/d3/bookings', at: 5 });
    expect(parseChunkRetry('{bad json')).toBeNull();
    expect(parseChunkRetry(JSON.stringify({ url: 1 }))).toBeNull();
    expect(parseChunkRetry(null)).toBeNull();
  });
});
