import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';

/**
 * TAS-4090: where a trip-refunds relay error shows: under the amount (with the highest allowed
 * amount), under the note, under the rejection reason, as "already decided" / "changed meanwhile"
 * (the page reloads), as "needs another admin", or as the "Ride unavailable" / "no permission" /
 * "not found" state.
 *
 * The API's own message on a refusal (400 / 409) is preferred; the translation is the fallback.
 */
export type RideTripRefundErrorTarget =
  | 'amount' | 'note' | 'rejection' | 'decided' | 'anotherAgent' | 'conflict' | 'filter'
  | 'general' | 'unavailable' | 'forbidden' | 'notFound';

export interface RideTripRefundError {
  target: RideTripRefundErrorTarget;
  /** Translation key (d3.ride.support.refunds.errors.*), the fallback text. */
  messageKey: string;
  /** The API's message as it came (400 / 409 only), or null. */
  apiMessage: string | null;
  errorCode: string | null;
  status: number;
  /** TRIP_REFUND_AMOUNT_TOO_HIGH: the highest amount allowed (data.maxHalalas), or null. */
  maxHalalas: number | null;
}

const BY_CODE: Record<string, { target: RideTripRefundErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  TRIP_REFUND_DECIDED: { target: 'decided', key: 'decided' },
  TRIP_REFUND_NEEDS_ANOTHER_AGENT: { target: 'anotherAgent', key: 'anotherAgent' },
  CONFLICT: { target: 'conflict', key: 'conflict' },
  TRIP_REFUND_AMOUNT_TOO_HIGH: { target: 'amount', key: 'amountTooHigh' },
  TRIP_REFUND_NOTE_REQUIRED: { target: 'note', key: 'noteRequired' },
  TRIP_REFUND_REJECTION_INVALID: { target: 'rejection', key: 'rejectionInvalid' },
  TRIP_REFUND_FILTER_INVALID: { target: 'filter', key: 'filter' },
  TRIP_REFUND_NOT_FOUND: { target: 'notFound', key: 'notFound' },
};

export function parseRideTripRefundError(err: unknown): RideTripRefundError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const rawCode = body?.errorCode ?? body?.code;
  const errorCode = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim().toUpperCase() : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  // A message that only repeats the code isn't words for the admin.
  const apiMessage = (status === 400 || status === 409) && raw && raw !== errorCode ? raw : null;
  const max = Number(body?.data?.maxHalalas ?? body?.maxHalalas);
  const maxHalalas = Number.isFinite(max) && max >= 0 ? Math.round(max) : null;
  const make = (target: RideTripRefundErrorTarget, key: string): RideTripRefundError => ({
    target, messageKey: `d3.ride.support.refunds.errors.${key}`, apiMessage, errorCode, status, maxHalalas,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key);
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('conflict', 'conflict');
  if (status === 0) return make('general', 'network');
  return make('general', 'general');
}

/** The words to show: the API's message when it sent one, else the translation. */
export function rideTripRefundErrorText(translate: TranslateService, e: RideTripRefundError, params?: Record<string, unknown>): string {
  return e.apiMessage ?? translate.instant(e.messageKey, params);
}
