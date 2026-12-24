import { HttpErrorResponse } from '@angular/common/http';

/**
 * Where an error shows: under the reason field, in the vehicle category picker (TAS-3536), as the
 * "Ride unavailable" state, or as a message.
 */
export type RideDriversErrorTarget = 'reason' | 'category' | 'general' | 'unavailable' | 'forbidden' | 'notFound';

export interface RideDriversError {
  target: RideDriversErrorTarget;
  /** Translation key (d3.ride.drivers.errors.*), used when the server sends no message. */
  messageKey: string;
  /** The server's `message`, shown as is (it comes in the request's language). */
  serverMessage: string | null;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its fallback message (the guide's error list). */
const BY_CODE: Record<string, { target: RideDriversErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  DRIVER_PROFILE_REASON_REQUIRED: { target: 'reason', key: 'reasonRequired' },
  DRIVER_PROFILE_REASON_TOO_LONG: { target: 'reason', key: 'reasonTooLong' },
  DRIVER_PROFILE_INVALID_TRANSITION: { target: 'general', key: 'invalidTransition' },
  DRIVER_REGISTRATION_INCOMPLETE: { target: 'general', key: 'registrationIncomplete' },
  DRIVER_IDENTITY_BY_NAFATH: { target: 'general', key: 'identityByNafath' },
  // TAS-3536: shown in the vehicle card's category picker. DRIVER_VEHICLE_NOT_FOUND is a 404 that
  // must not turn the page into "captain not found".
  DRIVER_VEHICLE_CATEGORY_REQUIRED: { target: 'category', key: 'categoryRequired' },
  CATEGORY_NOT_AVAILABLE: { target: 'category', key: 'categoryNotAvailable' },
  DRIVER_VEHICLE_NOT_FOUND: { target: 'category', key: 'vehicleNotFound' },
  // TAS-3560: deciding a car change. NOT_PENDING = the captain cancelled it or it was decided meanwhile.
  DRIVER_VEHICLE_CHANGE_NOT_PENDING: { target: 'general', key: 'vehicleChangeNotPending' },
  DRIVER_VEHICLE_PLATE_TAKEN: { target: 'general', key: 'plateTaken' },
  // TAS-3565 (C-020): approving an add when the captain reached 3 cars; a file type that is not a car's.
  DRIVER_VEHICLE_LIMIT_REACHED: { target: 'general', key: 'vehicleLimit' },
  DRIVER_DOCUMENT_TYPE_INVALID: { target: 'general', key: 'documentTypeInvalid' },
};

/**
 * Reads an error from the drivers relay. Known codes pick where the error shows; the text is the
 * server's `message` when it sends one (the guide: show `message` as is, rely on `errorCode`),
 * otherwise our own translation.
 */
export function parseRideDriversError(err: unknown): RideDriversError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' && !(http.error instanceof Blob) ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  const serverMessage = raw || null;
  const known = errorCode ? BY_CODE[errorCode] : undefined;
  const make = (target: RideDriversErrorTarget, key: string): RideDriversError => ({
    target, messageKey: `d3.ride.drivers.errors.${key}`, serverMessage, errorCode, status,
  });

  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('general', 'invalidTransition');
  if (status === 400 && /reason/i.test(errorCode ?? '')) return make('reason', 'reasonRequired');
  if (status === 0) return { ...make('general', 'network'), serverMessage: null };
  return make('general', 'general');
}

/** File requests use responseType 'blob', so their error body is a Blob: read it as JSON first. */
export async function readBlobError(err: unknown): Promise<unknown> {
  if (!(err instanceof HttpErrorResponse) || !(err.error instanceof Blob)) return err;
  let body: unknown = null;
  try {
    body = JSON.parse(await err.error.text());
  } catch {
    body = null;
  }
  return new HttpErrorResponse({ error: body, status: err.status, statusText: err.statusText, headers: err.headers, url: err.url ?? undefined });
}
