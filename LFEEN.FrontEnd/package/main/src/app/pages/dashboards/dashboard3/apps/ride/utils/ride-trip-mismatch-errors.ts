import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3734: where a mismatch-reports relay error shows: under the filters (a bad period or captain
 * id; the API's own message first), as the "Ride unavailable" / "no permission" state, or as a
 * general error with a retry.
 */
export type RideMismatchErrorTarget = 'filter' | 'unavailable' | 'forbidden' | 'general';

export interface RideMismatchError {
  target: RideMismatchErrorTarget;
  /** Translation key (d3.ride.support.mismatch.errors.*), the fallback text. */
  messageKey: string;
  /** The API's message as it came (400 only), or null. */
  apiMessage: string | null;
  errorCode: string | null;
  status: number;
}

export function parseRideMismatchError(err: unknown): RideMismatchError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  const apiMessage = status === 400 && raw && raw !== errorCode ? raw : null;
  const make = (target: RideMismatchErrorTarget, key: string): RideMismatchError => ({
    target, messageKey: `d3.ride.support.mismatch.errors.${key}`, apiMessage, errorCode, status,
  });

  if (errorCode === 'RIDE_ADMIN_NOT_CONFIGURED') return make('unavailable', 'unavailable');
  // A bad period (TRIP_MISMATCH_REPORTS_FILTER_INVALID) or a captain id that isn't a GUID (VALIDATION_ERROR).
  if (errorCode === 'TRIP_MISMATCH_REPORTS_FILTER_INVALID' || status === 400) return make('filter', 'filter');
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('unavailable', 'unavailable');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
