import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-4211: where a demand map relay error shows: the "Ride unavailable" / "no permission" page state,
 * the "check the filters" message (the page goes back to every zone, every category, 15 minutes),
 * or a general message.
 */
export type RideDemandErrorTarget = 'unavailable' | 'forbidden' | 'filter' | 'general';

export interface RideDemandError {
  target: RideDemandErrorTarget;
  /** Translation key (d3.ride.demandMap.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

export function parseRideDemandError(err: unknown): RideDemandError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RideDemandErrorTarget, key: string): RideDemandError => ({
    target, messageKey: `d3.ride.demandMap.errors.${key}`, errorCode, status,
  });

  if (errorCode === 'RIDE_ADMIN_NOT_CONFIGURED') return make('unavailable', 'unavailable');
  if (errorCode === 'DEMAND_MAP_FILTER_INVALID' || status === 400) return make('filter', 'filter');
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('unavailable', 'unavailable');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
