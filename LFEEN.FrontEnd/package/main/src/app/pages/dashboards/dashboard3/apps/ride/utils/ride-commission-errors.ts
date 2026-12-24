import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3687: where a commission-relay error shows: under the amounts, under the maximum, under the
 * start time, under the zone / category, as a "refresh and try again" conflict, or as a page state.
 */
export type RideCommissionErrorTarget =
  | 'amounts' | 'maximum' | 'effectiveFrom' | 'scope' | 'conflict' | 'general' | 'unavailable' | 'forbidden';

export interface RideCommissionError {
  target: RideCommissionErrorTarget;
  /** Translation key (d3.ride.commission.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

const BY_CODE: Record<string, { target: RideCommissionErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  COMMISSION_RULE_VALUE_INVALID: { target: 'amounts', key: 'valueInvalid' },
  COMMISSION_RULE_MAX_BELOW_MIN: { target: 'maximum', key: 'maxBelowMin' },
  COMMISSION_RULE_EFFECTIVE_FROM_INVALID: { target: 'effectiveFrom', key: 'effectiveFromInvalid' },
  ZONE_NOT_FOUND: { target: 'scope', key: 'zoneNotFound' },
  CATEGORY_NOT_FOUND: { target: 'scope', key: 'categoryNotFound' },
  COMMISSION_RULE_VERSION_CONFLICT: { target: 'conflict', key: 'versionConflict' },
};

export function parseRideCommissionError(err: unknown): RideCommissionError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RideCommissionErrorTarget, key: string): RideCommissionError => ({
    target, messageKey: `d3.ride.commission.errors.${key}`, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 409) return make('conflict', 'versionConflict');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
