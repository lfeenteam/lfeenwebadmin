import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';

/**
 * TAS-3736: where a driver-terms relay error shows. A title / body error sits under the fields
 * (the API does not say which language, so both of that kind are marked); `published`,
 * `outdated` and `conflict` sit above the form's buttons (or in the publish dialog); `notFound`,
 * `forbidden` and `unavailable` replace the page.
 */
export type RideDriverTermsErrorTarget =
  | 'title' | 'body' | 'published' | 'outdated' | 'conflict'
  | 'notFound' | 'forbidden' | 'unavailable' | 'network' | 'general'
  /** TAS-4145: the acceptances search / platform was refused; shown by the search, not over the page. */
  | 'filter';

export interface RideDriverTermsError {
  target: RideDriverTermsErrorTarget;
  /** Translation key (d3.ride.driverTerms.errors.*), the fallback text. */
  messageKey: string;
  /** The API's own message (already in the request's language), or null. */
  apiMessage: string | null;
  errorCode: string | null;
  status: number;
}

const BY_CODE: Record<string, RideDriverTermsErrorTarget> = {
  DRIVER_TERMS_TITLE_REQUIRED: 'title',
  DRIVER_TERMS_TITLE_TOO_LONG: 'title',
  DRIVER_TERMS_BODY_REQUIRED: 'body',
  DRIVER_TERMS_BODY_TOO_LONG: 'body',
  DRIVER_TERMS_ALREADY_PUBLISHED: 'published',
  DRIVER_TERMS_VERSION_OUTDATED: 'outdated',
  DRIVER_TERMS_VERSION_CONFLICT: 'conflict',
  DRIVER_TERMS_VERSION_NOT_FOUND: 'notFound',
  DRIVER_TERMS_ACCEPTANCES_FILTER_INVALID: 'filter',
  RIDE_ADMIN_NOT_CONFIGURED: 'unavailable',
};

export function parseRideDriverTermsError(err: unknown): RideDriverTermsError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const raw = typeof body?.message === 'string' ? body.message.trim() : '';
  const make = (target: RideDriverTermsErrorTarget, known: boolean): RideDriverTermsError => ({
    target,
    messageKey: `d3.ride.driverTerms.errors.${target}`,
    // Only a known code's message is shown as is; anything else gets our own words.
    apiMessage: known && raw && raw !== errorCode ? raw : null,
    errorCode,
    status,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known, known !== 'unavailable');
  if (status === 403) return make('forbidden', false);
  if (status === 404) return make('notFound', false);
  if (status === 409) return make('conflict', false);
  if (status === 0) return make('network', false);
  return make('general', false);
}

/** The text to show: the API's own words when it sent them for a known code, else ours. */
export function rideDriverTermsErrorText(translate: TranslateService, e: RideDriverTermsError): string {
  return e.apiMessage ?? translate.instant(e.messageKey);
}

/** Page states a load error turns into. */
export type RideDriverTermsPageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'notFound' | 'error';

export function driverTermsPageStatus(e: RideDriverTermsError): RideDriverTermsPageStatus {
  switch (e.target) {
    case 'forbidden': return 'forbidden';
    case 'unavailable': return 'unavailable';
    case 'notFound': return 'notFound';
    default: return 'error';
  }
}
