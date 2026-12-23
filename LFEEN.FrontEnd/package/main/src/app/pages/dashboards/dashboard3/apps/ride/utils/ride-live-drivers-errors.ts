import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3542: where a live captains relay error shows: the "Ride unavailable" / "no permission" page
 * state, the "invalid filter" message (the page falls back to every captain), or a general message.
 */
export type RideLiveErrorTarget = 'unavailable' | 'forbidden' | 'filter' | 'general';

export interface RideLiveError {
  target: RideLiveErrorTarget;
  /** Translation key (d3.ride.liveMap.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

export function parseRideLiveError(err: unknown): RideLiveError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RideLiveErrorTarget, key: string): RideLiveError => ({
    target, messageKey: `d3.ride.liveMap.errors.${key}`, errorCode, status,
  });

  if (errorCode === 'RIDE_ADMIN_NOT_CONFIGURED') return make('unavailable', 'unavailable');
  if (errorCode === 'VALIDATION_ERROR' || status === 400) return make('filter', 'filter');
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('unavailable', 'unavailable');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
