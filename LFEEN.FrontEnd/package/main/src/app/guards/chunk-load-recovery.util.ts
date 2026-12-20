// Shared by ChunkLoadErrorHandler and ChunkLoadRecoveryService (BUG-4035).

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'chunkloaderror',
];

/** sessionStorage key: the page we reloaded for after its chunk failed, and when. */
export const CHUNK_RETRY_KEY = 'chunk-load-retry';

/** A reload for the same page within this window that fails again shows the error instead. */
export const CHUNK_RETRY_WINDOW_MS = 2 * 60 * 1000;

export interface ChunkRetry {
  url: string;
  at: number;
}

/** Zone wraps unhandled promise rejections; the original error sits on `rejection`. */
export function unwrapError(error: unknown): unknown {
  const rejection = (error as { rejection?: unknown } | null)?.rejection;
  return rejection ?? error;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
}

export function isChunkLoadError(error: unknown): boolean {
  const message = `${errorMessage(error)} ${errorMessage(unwrapError(error))}`.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
}

/**
 * First failure for a page → reload straight to that page (a new deploy usually fixes it).
 * The same page failing again soon after that reload → stop and show the error with a retry.
 * Offline → never reload: the browser would replace the whole app with its own
 * "no internet" page (BUG-4519); show the error instead.
 */
export function chunkRecoveryAction(
  url: string,
  lastRetry: ChunkRetry | null,
  now: number,
  online = true
): 'reload' | 'show-error' {
  if (!online) return 'show-error';
  const retriedRecently =
    !!lastRetry && lastRetry.url === url && now - lastRetry.at >= 0 && now - lastRetry.at < CHUNK_RETRY_WINDOW_MS;
  return retriedRecently ? 'show-error' : 'reload';
}

/**
 * ErrorHandler (dynamic imports outside navigation, e.g. a dialog): reload at most once per
 * retry window, and never offline (BUG-4519). The stored time survives the reload, so a chunk
 * that keeps failing no longer reloads the page on every click.
 */
export function canReloadForChunkError(lastReloadAt: number | null, now: number, online: boolean): boolean {
  if (!online) return false;
  if (lastReloadAt === null) return true;
  const elapsed = now - lastReloadAt;
  return elapsed < 0 || elapsed >= CHUNK_RETRY_WINDOW_MS;
}

/** The stored reload time; an older build stored '1', which reads as long ago. */
export function parseReloadAt(raw: string | null): number | null {
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function parseChunkRetry(raw: string | null): ChunkRetry | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return typeof value?.url === 'string' && typeof value?.at === 'number' ? value : null;
  } catch {
    return null;
  }
}
