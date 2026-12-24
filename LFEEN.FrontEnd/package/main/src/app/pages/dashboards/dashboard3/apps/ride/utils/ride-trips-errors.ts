import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3596: where a trips-relay error shows: under the filters, under the emergency reason, as the
 * "Ride unavailable" / "no permission" / "trip not found" state, or as a message.
 */
export type RideTripsErrorTarget = 'filter' | 'reason' | 'transition' | 'general' | 'unavailable' | 'forbidden' | 'notFound';

export interface RideTripsError {
  target: RideTripsErrorTarget;
  /** Translation key (d3.ride.trips.errors.*). */
  messageKey: string;
  /** The server's `message` when it sends a readable one. */
  serverMessage: string | null;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its message (the guide's error table). */
const BY_CODE: Record<string, { target: RideTripsErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  ADMIN_TRIPS_FILTER_INVALID: { target: 'filter', key: 'filterInvalid' },
  TRIP_REASON_REQUIRED: { target: 'reason', key: 'reasonRequired' },
  TRIP_REASON_TOO_LONG: { target: 'reason', key: 'reasonTooLong' },
  TRIP_NOT_FOUND: { target: 'notFound', key: 'notFound' },
  TRIP_INVALID_TRANSITION: { target: 'transition', key: 'invalidTransition' },
};

/** A message that is only the error code (some relays repeat it) isn't worth showing. */
function readable(message: string, errorCode: string | null): string | null {
  const text = message.trim();
  if (!text || text === errorCode || /^[A-Z0-9_]+$/.test(text)) return null;
  return text;
}

export function parseRideTripsError(err: unknown): RideTripsError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const serverMessage = typeof body?.message === 'string' ? readable(body.message, errorCode) : null;
  const make = (target: RideTripsErrorTarget, key: string): RideTripsError => ({
    target, messageKey: `d3.ride.trips.errors.${key}`, serverMessage, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('transition', 'invalidTransition');
  if (status === 0) return { ...make('general', 'network'), serverMessage: null };
  return make('general', 'general');
}
