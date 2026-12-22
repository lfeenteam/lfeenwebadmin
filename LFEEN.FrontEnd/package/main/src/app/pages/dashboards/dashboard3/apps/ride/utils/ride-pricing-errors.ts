import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3596: where a pricing-relay error shows: under the amounts, under the start time, under the
 * zone / category, as a "try again" conflict, or as a page state.
 */
export type RidePricingErrorTarget = 'amounts' | 'effectiveFrom' | 'scope' | 'conflict' | 'general' | 'unavailable' | 'forbidden';

export interface RidePricingError {
  target: RidePricingErrorTarget;
  /** Translation key (d3.ride.pricing.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

const BY_CODE: Record<string, { target: RidePricingErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  PRICING_RULE_VALUE_INVALID: { target: 'amounts', key: 'valueInvalid' },
  PRICING_RULE_EFFECTIVE_FROM_INVALID: { target: 'effectiveFrom', key: 'effectiveFromInvalid' },
  ZONE_NOT_FOUND: { target: 'scope', key: 'zoneNotFound' },
  CATEGORY_NOT_FOUND: { target: 'scope', key: 'categoryNotFound' },
  PRICING_RULE_VERSION_CONFLICT: { target: 'conflict', key: 'versionConflict' },
};

export function parseRidePricingError(err: unknown): RidePricingError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RidePricingErrorTarget, key: string): RidePricingError => ({
    target, messageKey: `d3.ride.pricing.errors.${key}`, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 409) return make('conflict', 'versionConflict');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
