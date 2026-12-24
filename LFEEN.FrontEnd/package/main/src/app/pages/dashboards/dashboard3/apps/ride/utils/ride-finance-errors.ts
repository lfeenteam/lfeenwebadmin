import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3724: where a finance-relay error shows. `unavailable` (Ride isn't set up on this server) and
 * `forbidden` (no RideFinance.View) replace the page; `filter` sits by the period / range / zone /
 * category; the rest is a "try again" message.
 */
export type RideFinanceErrorTarget = 'unavailable' | 'forbidden' | 'filter' | 'general';

export interface RideFinanceError {
  target: RideFinanceErrorTarget;
  /** Translation key (d3.ride.finance.errors.*). */
  messageKey: string;
  errorCode: string | null;
  /** The relay's own message (localized by Accept-Language), shown for a filter error when present. */
  message: string | null;
  status: number;
}

export const RIDE_ADMIN_NOT_CONFIGURED = 'RIDE_ADMIN_NOT_CONFIGURED';
export const ADMIN_TRIPS_FILTER_INVALID = 'ADMIN_TRIPS_FILTER_INVALID';

export function parseRideFinanceError(err: unknown, body?: Record<string, unknown> | null): RideFinanceError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const b: any = body ?? (http?.error && typeof http.error === 'object' && !(http.error instanceof Blob) ? http.error : null);
  const errorCode = typeof b?.errorCode === 'string' && b.errorCode ? b.errorCode : null;
  const message = typeof b?.message === 'string' && b.message.trim() && b.message !== errorCode ? b.message.trim() : null;
  const make = (target: RideFinanceErrorTarget, key: string): RideFinanceError => ({
    target, messageKey: `d3.ride.finance.errors.${key}`, errorCode, message, status,
  });

  if (errorCode === RIDE_ADMIN_NOT_CONFIGURED) return make('unavailable', 'unavailable');
  if (errorCode === ADMIN_TRIPS_FILTER_INVALID) return make('filter', 'filterInvalid');
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 400) return make('filter', 'filterInvalid');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}

/** An export's error body: with responseType 'blob' the JSON error comes back as a Blob too. */
export async function readFinanceErrorBody(error: unknown): Promise<Record<string, unknown> | null> {
  if (error instanceof Blob) {
    try {
      const parsed = JSON.parse(await error.text());
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
}
