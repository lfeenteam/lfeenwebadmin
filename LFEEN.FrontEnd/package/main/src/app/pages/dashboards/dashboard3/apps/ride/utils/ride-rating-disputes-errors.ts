import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';

/**
 * TAS-3679: where a rating-disputes relay error shows: under the decision's note, as "nothing to
 * exclude" / "too early to refuse" (TAS-3904: the server's words, then the page reloads), as
 * "already decided" (the page reloads), as the "Ride
 * unavailable" / "no permission" / "not found" state, or as a message.
 *
 * The API's own message on a refusal (400 / 409) is preferred; the translation is the fallback.
 */
export type RideRatingDisputeErrorTarget =
  | 'note' | 'nothingToExclude' | 'tooEarly' | 'decided' | 'filter' | 'general' | 'unavailable' | 'forbidden' | 'notFound';

export interface RideRatingDisputeError {
  target: RideRatingDisputeErrorTarget;
  /** Translation key (d3.ride.support.disputes.errors.*), the fallback text. */
  messageKey: string;
  /** The API's message as it came (400 / 409 only), or null. */
  apiMessage: string | null;
  errorCode: string | null;
  status: number;
}

const BY_CODE: Record<string, { target: RideRatingDisputeErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  TRIP_RATING_DISPUTE_DECISION_NOTE_REQUIRED: { target: 'note', key: 'noteRequired' },
  TRIP_RATING_DISPUTE_DECISION_NOTE_TOO_LONG: { target: 'note', key: 'noteTooLong' },
  TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE: { target: 'nothingToExclude', key: 'nothingToExclude' },
  // TAS-3904 (BUG-4889): refusing before the rider's rating window ends (refusableFromUtc).
  TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE: { target: 'tooEarly', key: 'tooEarlyToRefuse' },
  TRIP_RATING_DISPUTE_DECIDED: { target: 'decided', key: 'decided' },
  TRIP_RATING_DISPUTE_FILTER_INVALID: { target: 'filter', key: 'filter' },
  TRIP_RATING_DISPUTE_NOT_FOUND: { target: 'notFound', key: 'notFound' },
};

export function parseRideRatingDisputeError(err: unknown): RideRatingDisputeError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  // TAS-3904: the code may come as `errorCode` or `code` (as isStaleError reads it too).
  const rawCode = body?.errorCode ?? body?.code;
  const errorCode = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim().toUpperCase() : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  // A message that only repeats the code isn't words for the admin.
  const apiMessage = (status === 400 || status === 409) && raw && raw !== errorCode ? raw : null;
  const make = (target: RideRatingDisputeErrorTarget, key: string): RideRatingDisputeError => ({
    target, messageKey: `d3.ride.support.disputes.errors.${key}`, apiMessage, errorCode, status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('decided', 'decided');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}

/** The words to show: the API's message when it sent one, else the translation. */
export function rideRatingDisputeErrorText(translate: TranslateService, e: RideRatingDisputeError): string {
  return e.apiMessage ?? translate.instant(e.messageKey);
}
