import { HttpErrorResponse } from '@angular/common/http';

/**
 * TAS-3664: where a trip-chat relay error shows: "the chat is private" (no report or SOS on the
 * trip), under the reports filter, under the review note, as the "Ride unavailable" / "no
 * permission" / "not found" state, or as a message.
 */
export type RideTripChatErrorTarget = 'private' | 'filter' | 'note' | 'notFound' | 'unavailable' | 'forbidden' | 'general';

export interface RideTripChatError {
  target: RideTripChatErrorTarget;
  /** Translation key (d3.ride.trips.chat.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its message (the guide's part 8). */
const BY_CODE: Record<string, { target: RideTripChatErrorTarget; key: string }> = {
  TRIP_CHAT_ADMIN_NOT_ALLOWED: { target: 'private', key: 'private' },
  TRIP_CHAT_FILTER_INVALID: { target: 'filter', key: 'filterInvalid' },
  TRIP_CHAT_REPORT_NOTE_TOO_LONG: { target: 'note', key: 'noteTooLong' },
  TRIP_CHAT_REPORT_NOT_FOUND: { target: 'notFound', key: 'reportNotFound' },
  TRIP_NOT_FOUND: { target: 'notFound', key: 'notFound' },
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
};

export function parseRideTripChatError(err: unknown): RideTripChatError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const make = (target: RideTripChatErrorTarget, key: string): RideTripChatError => ({
    target, messageKey: `d3.ride.trips.chat.errors.${key}`, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}
