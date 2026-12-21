import { HttpErrorResponse } from '@angular/common/http';

/** Where a form error shows: under one field, as a general message, or as the "Ride unavailable" state. */
export type RideZonesErrorTarget = 'code' | 'name' | 'point' | 'radius' | 'seats' | 'sortOrder' | 'general' | 'unavailable';

export interface RideZonesError {
  target: RideZonesErrorTarget;
  /** Translation key of the message (d3.ride.zones.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its message, as the guide's error table says. */
const BY_CODE: Record<string, { target: RideZonesErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  ZONE_CODE_INVALID: { target: 'code', key: 'zoneCodeInvalid' },
  ZONE_CODE_TAKEN: { target: 'code', key: 'zoneCodeTaken' },
  ZONE_NAME_REQUIRED: { target: 'name', key: 'zoneNameRequired' },
  ZONE_POINT_INVALID: { target: 'point', key: 'pointInvalid' },
  ZONE_RADIUS_INVALID: { target: 'radius', key: 'radiusInvalid' },
  ZONE_NOT_FOUND: { target: 'general', key: 'zoneNotFound' },
  CATEGORY_KEY_INVALID: { target: 'code', key: 'categoryKeyInvalid' },
  CATEGORY_KEY_TAKEN: { target: 'code', key: 'categoryKeyTaken' },
  CATEGORY_NAME_REQUIRED: { target: 'name', key: 'categoryNameRequired' },
  CATEGORY_SEATS_INVALID: { target: 'seats', key: 'seatsInvalid' },
  CATEGORY_SORT_ORDER_INVALID: { target: 'sortOrder', key: 'sortOrderInvalid' },
  CATEGORY_NOT_FOUND: { target: 'general', key: 'categoryNotFound' },
};

/**
 * Reads an error from the zones / categories relay. The page relies on `errorCode`
 * (Ride's `message` may come in English); anything unknown is a general error.
 */
export function parseRideZonesError(err: unknown): RideZonesError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const known = errorCode ? BY_CODE[errorCode] : undefined;

  if (known) return { target: known.target, messageKey: `d3.ride.zones.errors.${known.key}`, errorCode, status };
  if (status === 403) return { target: 'general', messageKey: 'd3.ride.zones.errors.forbidden', errorCode, status };
  return { target: 'general', messageKey: 'd3.ride.zones.errors.general', errorCode, status };
}
