import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3659: where a safety-relay error shows: under the close dialog's outcome or note, as "already
 * closed" (the page reloads), as the "Ride unavailable" / "no permission" / "not found" state, or as
 * a message.
 */
export type RideSafetyErrorTarget = 'outcome' | 'note' | 'resolved' | 'filter' | 'general' | 'unavailable' | 'forbidden' | 'notFound';

export interface RideSafetyError {
  target: RideSafetyErrorTarget;
  /** Translation key (d3.ride.safety.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its message (the guide's error list). */
const BY_CODE: Record<string, { target: RideSafetyErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  SAFETY_INCIDENT_FILTER_INVALID: { target: 'filter', key: 'filterInvalid' },
  SAFETY_INCIDENT_OUTCOME_INVALID: { target: 'outcome', key: 'outcomeInvalid' },
  SAFETY_INCIDENT_NOTE_REQUIRED: { target: 'note', key: 'noteRequired' },
  SAFETY_INCIDENT_NOTE_TOO_LONG: { target: 'note', key: 'noteTooLong' },
  SAFETY_INCIDENT_ALREADY_RESOLVED: { target: 'resolved', key: 'alreadyResolved' },
  SAFETY_INCIDENT_NOT_FOUND: { target: 'notFound', key: 'notFound' },
};

export function parseRideSafetyError(err: unknown): RideSafetyError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RideSafetyErrorTarget, key: string): RideSafetyError => ({
    target, messageKey: `d3.ride.safety.errors.${key}`, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('resolved', 'alreadyResolved');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
