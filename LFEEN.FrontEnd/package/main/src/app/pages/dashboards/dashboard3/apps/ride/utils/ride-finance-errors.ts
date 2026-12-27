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
/** The finance relay's own code for a bad period / range (BUG-4700). */
export const ADMIN_FINANCE_FILTER_INVALID = 'ADMIN_FINANCE_FILTER_INVALID';
/** TAS-3889: an unknown zone (404) or category (400), on the dashboard and the exports alike. */
export const ZONE_NOT_FOUND = 'ZONE_NOT_FOUND';
export const CATEGORY_NOT_AVAILABLE = 'CATEGORY_NOT_AVAILABLE';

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
  if (errorCode === ADMIN_TRIPS_FILTER_INVALID || errorCode === ADMIN_FINANCE_FILTER_INVALID) return make('filter', 'filterInvalid');
  // Checked before the status: ZONE_NOT_FOUND is a 404 and would otherwise read as a server error.
  if (errorCode === ZONE_NOT_FOUND) return make('filter', 'zoneNotFound');
  if (errorCode === CATEGORY_NOT_AVAILABLE) return make('filter', 'categoryNotAvailable');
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
