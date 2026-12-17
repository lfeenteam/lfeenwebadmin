import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { transportErrorMessage } from '../../../utils/transport-error.util';

/**
 * Codes the server uses for several different validation failures, each with its own specific
 * message (e.g. the fixed-amount cap quotes the limit) — show that message when there is one,
 * and fall back to our generic translation only when it's missing.
 */
const SERVER_MESSAGE_FIRST_CODES = new Set(['SUBSCRIPTION_DISCOUNT_VALIDATION']);

/**
 * The admin API forwards EQAMATIK errors as `{ success: false, message, errorCode }`.
 * errorCode is the stable contract (the message wording can change), so a known code is
 * shown from our own translations; otherwise the localized server message is used.
 * EQAMATIK's own 401/403/422 reach us as 502, hence the generic network message.
 */
export function resolveSubscriptionError(err: unknown, translate: TranslateService): string {
  const e = err as HttpErrorResponse;
  const t = (key: string) => translate.instant(`d3.subscriptionErrors.${key}`);
  const message: string = typeof e?.error?.message === 'string' ? e.error.message.trim() : '';
  const code: string = typeof e?.error?.errorCode === 'string' ? e.error.errorCode : '';

  if (code && message && SERVER_MESSAGE_FIRST_CODES.has(code)) return message;
  // BUG-4156: a refused category comes back as a bare English «Invalid value.» — say what it is.
  // Only this field: other VALIDATION_ERRORs carry a useful server message (e.g. the length limit).
  if (code === 'VALIDATION_ERROR' && hasFieldError(e?.error, 'category')) return t('invalidCategory');
  if (code) {
    const key = `d3.subscriptionErrors.codes.${code}`;
    const translated = translate.instant(key);
    if (translated !== key) return translated;
  }

  const transport = transportErrorMessage(err, translate);
  if (transport) return transport;
  // BUG-3669: status 0 = the request never reached the server (no connection / blocked) — not a server error.
  if (e?.status === 0) return t('offline');
  if (!e?.status || e.status >= 500) return t('network');
  if (e.status === 403) return t('forbidden');
  if (e.status === 404) return message || t('notFound');
  if ((e.status === 400 || e.status === 409) && message) return message;
  if (e.status === 409) return t('stale');

  return t('generic');
}

/**
 * BUG-4347: the server refused the request's category (400 VALIDATION_ERROR on `category`). The create
 * form shows this on the category field itself; resolveSubscriptionError keeps the edit wording.
 */
export function isCategoryValidationError(err: unknown): boolean {
  const e = err as HttpErrorResponse;
  return e?.error?.errorCode === 'VALIDATION_ERROR' && hasFieldError(e?.error, 'category');
}

/**
 * True when a VALIDATION_ERROR body names `field` — as `errors: [{ field, message }]` or as a
 * `errors` / `fieldErrors` object keyed by field. Matched case-insensitively, by last path segment
 * (`Category`, `request.category`).
 */
function hasFieldError(body: any, field: string): boolean {
  const matches = (name: unknown) =>
    typeof name === 'string' && name.split('.').pop()!.toLowerCase() === field.toLowerCase();
  for (const bag of [body?.errors, body?.fieldErrors]) {
    if (Array.isArray(bag)) {
      if (bag.some(x => matches(x?.field))) return true;
    } else if (bag && typeof bag === 'object') {
      if (Object.keys(bag).some(matches)) return true;
    }
  }
  return false;
}

/**
 * BUG-3669: true once a text field has reached its column size. maxlength stops typing at the
 * limit silently, so the form shows "at most N characters" from this point on.
 */
export function atLengthLimit(value: string | null | undefined, max: number): boolean {
  return (value?.length ?? 0) >= max;
}

/** What an edit dialog closes with when its save was refused as stale, so the page reloads without a success toast. */
export const STALE_DIALOG_RESULT = 'stale';

/**
 * A PUT /catalog/{id} or /period-options/{id} refused because the row changed since it was loaded
 * (its `rowVersion` no longer matches `expectedRowVersion`, BUG-3697). Nothing was written; the
 * caller shows the server's message (resolveSubscriptionError) and reloads before another try.
 * Business 409s with their own code (e.g. SUBSCRIPTION_SERVICE_BILLING_STYLE_LOCKED) are not
 * conflicts: the admin's input is still valid to fix and resend.
 */
export function isCatalogConflict(err: unknown): boolean {
  const e = err as HttpErrorResponse;
  if (e?.status !== 409) return false;
  const code: string = typeof e?.error?.errorCode === 'string' ? e.error.errorCode : '';
  return !code || /CONFLICT|CONCURRENCY|ROW_?VERSION|STALE/i.test(code);
}

/**
 * The item changed or disappeared server-side, so the list should be reloaded: a 404, or a 409
 * such as an already-processed order or SUBSCRIPTION_PROPERTY_NOT_ELIGIBLE (property banned
 * after the order was placed). SUBSCRIPTION_ORDER_PARTIALLY_ACTIVATED is the exception — the
 * guide says to only show its message.
 */
export function isStaleSubscriptionError(err: unknown): boolean {
  const e = err as HttpErrorResponse;
  if (e?.status === 404) return true;
  return e?.status === 409 && e?.error?.errorCode !== 'SUBSCRIPTION_ORDER_PARTIALLY_ACTIVATED';
}
