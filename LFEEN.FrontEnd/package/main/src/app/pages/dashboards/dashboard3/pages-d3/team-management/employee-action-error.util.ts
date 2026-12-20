import { TranslateService } from '@ngx-translate/core';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import { transportErrorMessage } from '../../utils/transport-error.util';

/**
 * The employee no longer exists (deleted from another tab or by another admin): 404 or *_NOT_FOUND.
 * The list is stale, so the caller reloads it (BUG-3908).
 */
export function isEmployeeGoneError(err: unknown): boolean {
  const e = err as { status?: number; error?: { errorCode?: unknown; code?: unknown } | null } | null;
  const code = String(e?.error?.errorCode ?? e?.error?.code ?? '').toUpperCase();
  return e?.status === 404 || code.endsWith('NOT_FOUND');
}

/**
 * Toast text for a refused delete / activate / deactivate of an employee (BUG-3908):
 * - 503 / 408 / 429: the shared transport message;
 * - a server or network failure (0 / 5xx): our own generic text (`fallbackKey`), as before;
 * - anything else (400 own account / super admin, 404, 403…): the server's localized
 *   `errors[].message`, else `message`, else `fallbackKey`.
 */
export function employeeActionErrorMessage(err: unknown, translate: TranslateService, fallbackKey: string): string {
  const transport = transportErrorMessage(err, translate);
  if (transport) return transport;
  const fallback = translate.instant(fallbackKey);
  const status = (err as { status?: number } | null)?.status;
  if (typeof status !== 'number' || status === 0 || status >= 500) return fallback;
  return extractApiErrorMessage(err, fallback);
}
