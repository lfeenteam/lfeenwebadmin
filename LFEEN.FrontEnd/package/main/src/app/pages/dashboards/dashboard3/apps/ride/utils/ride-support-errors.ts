import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';

/**
 * TAS-3673: where a support-cases relay error shows: under the close dialog's outcome or note, as
 * "already closed" (the page reloads), as the "Ride unavailable" / "no permission" / "not found"
 * state, or as a message.
 *
 * The task asks for the API's own message on a refusal (400 / 409), so `apiMessage` carries it and
 * `text()` prefers it; the translation (messageKey) is only the fallback when the API sends none.
 */
export type RideSupportErrorTarget =
  | 'outcome' | 'note' | 'closed' | 'general' | 'unavailable' | 'forbidden' | 'notFound'
  // TAS-3818, the case's conversation: under the reply box, under the attached photo, or the 200-message limit.
  | 'message' | 'photo' | 'limit';

export interface RideSupportError {
  target: RideSupportErrorTarget;
  /** Translation key (d3.ride.support.errors.*), the fallback text. */
  messageKey: string;
  /** The API's message as it came (400 / 409 only), or null. */
  apiMessage: string | null;
  errorCode: string | null;
  status: number;
}

/** errorCode → where it shows and its fallback message. */
const BY_CODE: Record<string, { target: RideSupportErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  TRIP_SUPPORT_OUTCOME_INVALID: { target: 'outcome', key: 'outcomeInvalid' },
  TRIP_SUPPORT_NOTE_REQUIRED: { target: 'note', key: 'noteRequired' },
  TRIP_SUPPORT_NOTE_TOO_LONG: { target: 'note', key: 'noteTooLong' },
  TRIP_SUPPORT_CASE_CLOSED: { target: 'closed', key: 'closed' },
  TRIP_SUPPORT_CASE_NOT_FOUND: { target: 'notFound', key: 'notFound' },
  TRIP_SUPPORT_MESSAGE_REQUIRED: { target: 'message', key: 'messageRequired' },
  TRIP_SUPPORT_MESSAGE_TOO_LONG: { target: 'message', key: 'messageTooLong' },
  TRIP_SUPPORT_MESSAGE_PHOTO_INVALID: { target: 'photo', key: 'photoInvalid' },
  TRIP_SUPPORT_MESSAGE_LIMIT: { target: 'limit', key: 'messageLimit' },
};

export function parseRideSupportError(err: unknown): RideSupportError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  // A message that only repeats the code isn't words for the admin.
  const apiMessage = (status === 400 || status === 409) && raw && raw !== errorCode ? raw : null;
  const make = (target: RideSupportErrorTarget, key: string): RideSupportError => ({
    target, messageKey: `d3.ride.support.errors.${key}`, apiMessage, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('closed', 'closed');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}

/** The words to show: the API's message when it sent one, else the translation. */
export function rideSupportErrorText(translate: TranslateService, e: RideSupportError): string {
  return e.apiMessage ?? translate.instant(e.messageKey);
}
