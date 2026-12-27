import { Injectable } from '@angular/core';

/**
 * TAS-3308 — the 409 code the API sends when a record changed after the page loaded it
 * (another tab or another admin): an approve/reject on an item that is no longer pending,
 * or a save carrying an old version. Nothing was written.
 */
export const STALE_STATE = 'STALE_STATE';

/**
 * Codes treated as STALE_STATE. settings/general answers its own code for the same case
 * (confirmed on test, 24/12). Business 409s (key exists, IBAN mismatch, partial activation…)
 * are NOT here: they keep their own messages.
 */
const STALE_CODES = new Set([STALE_STATE, 'PLATFORM_SETTINGS_CONFLICT']);

/** True for a 409 whose code says the record changed since it was loaded (TAS-3308). */
export function isStaleError(err: unknown): boolean {
  const e = err as { status?: unknown; error?: { errorCode?: unknown; code?: unknown } | null } | null;
  if (e?.status !== 409) return false;
  const code = e.error?.errorCode ?? e.error?.code;
  return typeof code === 'string' && STALE_CODES.has(code.trim().toUpperCase());
}

/**
 * The version a GET returned, in a form that can be sent back exactly as received, or null
 * to send nothing (the server then skips the check, as before TAS-3308).
 *
 * A number outside the safe integer range lost digits when the JSON was parsed: sending it
 * back would refuse every save as stale, so it is not sent.
 */
export function sendableVersion(value: unknown): string | number | null {
  if (typeof value === 'string') return value.trim() ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  return null;
}

/**
 * Set by StaleStateInterceptor right after it shows the shared conflict message. The page's
 * own error handler runs in the same task and would toast a second message on top of it
 * (its generic "couldn't save", or an older conflict text): SessionAwareToastrService drops
 * error/warning toasts until that task ends. Toasts shown later are not affected.
 */
@Injectable({ providedIn: 'root' })
export class StaleStateNotice {
  private quiet = false;

  begin(): void {
    this.quiet = true;
    setTimeout(() => (this.quiet = false));
  }

  get isActive(): boolean {
    return this.quiet;
  }
}
