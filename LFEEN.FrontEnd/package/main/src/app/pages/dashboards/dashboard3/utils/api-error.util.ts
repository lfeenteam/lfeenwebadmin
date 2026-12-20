import { TranslateService } from '@ngx-translate/core';
import { isForbiddenError } from './transport-error.util';

export function extractApiErrorMessage(err: any, fallback: string): string {
  const apiErrors = err?.error?.errors;
  if (Array.isArray(apiErrors) && apiErrors.length > 0) {
    return apiErrors.map((e: any) => e?.message).filter(Boolean).join(' - ') || fallback;
  }
  return err?.error?.message || fallback;
}

/** Generic "no permission for this action" toast (BUG-3836). */
export const FORBIDDEN_ACTION_KEY = 'd3.toast.forbidden';

/**
 * Toast text for a failed write action. Same as extractApiErrorMessage, except that a 403
 * the server sent without a message — the real [HasPermission] refusal has an empty body —
 * reads "no permission" instead of the generic "couldn't save" fallback (BUG-3836).
 * A 403 that carries its own message (a business rule) still shows that message.
 */
export function actionErrorMessage(err: any, translate: TranslateService, fallbackKey: string): string {
  const fallback = translate.instant(isForbiddenError(err) ? FORBIDDEN_ACTION_KEY : fallbackKey);
  return extractApiErrorMessage(err, fallback);
}

/**
 * True when a write action (activate / deactivate / delete…) failed because the record no
 * longer exists — deleted from another tab or by another admin. The caller then refreshes
 * its list instead of leaving a row whose every button fails again (BUG-4375).
 *
 * - A *_NOT_FOUND code counts whatever the status (some services turn a 200
 *   { success: false } into a 400).
 * - A bare 404 counts only with an API body (object): a missing route or a proxy page
 *   (no body / HTML) is not a deleted record.
 * - Unlike classifyLoadError, a 400 without the code does not count: on an action it is
 *   a business-rule refusal, not a missing record.
 */
export function isRecordGoneError(err: any): boolean {
  if (!err?.status) return false;
  const body = err?.error;
  const code = [body?.errorCode, body?.code].find((v): v is string => typeof v === 'string') ?? '';
  if (/NOT_FOUND$/i.test(code.trim())) return true;
  return err.status === 404 && !!body && typeof body === 'object';
}

export type LoadFailure = 'notFound' | 'forbidden' | 'error';

/**
 * Sorts a failed page load into "the record doesn't exist", "no permission" and anything else.
 * 404 / *_NOT_FOUND is a missing record; 400 is what the API returns for a
 * malformed id (e.g. "xyz"), which is just as missing from the user's view.
 * 403 is a missing permission — a retry can't help, so it isn't a connection error (BUG-3836).
 */
export function classifyLoadError(err: any): LoadFailure {
  const code = String(err?.error?.code ?? err?.error?.errorCode ?? '');
  if (err?.status === 404 || err?.status === 400 || code.endsWith('NOT_FOUND')) return 'notFound';
  return isForbiddenError(err) ? 'forbidden' : 'error';
}

export interface ApiFieldError {
  /** Lower-cased field name without the JSON "$." prefix, e.g. "displayorder". */
  field: string;
  /**
   * The server's own (localized) text, or null when it came from ASP.NET model binding
   * (English framework text such as "The value '…' is not valid for X."), which the
   * caller should replace with its own message.
   */
  message: string | null;
}

/**
 * "$.displayOrder" / "DisplayOrder" → "displayorder".
 * The API names validator fields after the request property, e.g. "Request.CurrentPassword"
 * → "currentpassword" (BUG-3865). A bare "request" (the whole body failed to bind) is kept.
 */
export function normalizeApiField(field: unknown): string {
  return String(field ?? '')
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/^request\./i, '')
    .toLowerCase();
}

/**
 * Field errors from a 400 in either shape the API returns:
 * - our envelope: `{ errors: [{ field, message }] }`
 * - ASP.NET ValidationProblemDetails (model binding, e.g. int overflow):
 *   `{ errors: { "MaxStayDays": ["…"], "$.displayOrder": ["…"], "request": ["…"] } }`
 * The "request" entry only says the whole body failed to bind, so it is dropped.
 */
export function extractApiFieldErrors(err: any): ApiFieldError[] {
  const errors = err?.error?.errors;
  if (Array.isArray(errors)) {
    return errors
      .filter((e: any) => e?.message)
      .map((e: any) => ({ field: normalizeApiField(e.field), message: String(e.message) }));
  }
  if (errors && typeof errors === 'object') {
    return Object.keys(errors)
      .map(normalizeApiField)
      .filter((field) => field && field !== 'request')
      .map((field) => ({ field, message: null }));
  }
  return [];
}
