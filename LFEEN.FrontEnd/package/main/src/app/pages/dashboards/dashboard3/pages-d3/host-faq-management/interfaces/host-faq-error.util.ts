import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { extractApiFieldErrors } from '../../../utils/api-error.util';
import { transportErrorMessage } from '../../../utils/transport-error.util';

export type HostFaqFormField = 'questionAr' | 'questionEn' | 'answerAr' | 'answerEn' | 'displayOrder';

export interface HostFaqError {
  /** Server messages (already localized) keyed by the dialog's form control. */
  fieldErrors: Partial<Record<HostFaqFormField, string>>;
  /** Shown above the dialog buttons / as a toast when no field claims the error. */
  message: string | null;
  errorCode: string | null;
  notFound: boolean;
}

const SERVER_FIELD_TO_FORM: Record<string, HostFaqFormField> = {
  questionar: 'questionAr',
  questionen: 'questionEn',
  answerar: 'answerAr',
  answeren: 'answerEn',
  displayorder: 'displayOrder',
};

/**
 * Errors from the daily host FAQ calls (list / add / edit / show-hide / delete) come as
 * `{ success: false, message, errorCode, errors? }`, the message already in the UI language
 * (Accept-Language) — shown as is. A 404 (or a *_NOT_FOUND code) means the row is gone and
 * the caller reloads the list. Same handling as the service app tab.
 */
export function parseHostFaqError(err: unknown, translate: TranslateService): HostFaqError {
  const e = err as HttpErrorResponse;
  const body = (e?.error ?? {}) as { message?: unknown; errorCode?: unknown; code?: unknown };
  const generic = translate.instant('d3.toast.errorOp');
  const errorCode = typeof body.errorCode === 'string' ? body.errorCode
    : typeof body.code === 'string' ? body.code : null;
  const apiMessage = typeof body.message === 'string' ? body.message.trim() : '';
  const notFound = e?.status === 404 || (!!errorCode && /NOT_FOUND$/i.test(errorCode));

  const transport = transportErrorMessage(err, translate);
  if (transport) return { fieldErrors: {}, message: transport, errorCode, notFound: false };
  if (!e?.status || e.status >= 500) return { fieldErrors: {}, message: generic, errorCode, notFound: false };

  // Model-binding errors (e.g. an int overflow) carry English framework text → local text.
  const invalid = translate.instant('d3.hostFaq.dialog.validation.invalidValue');
  const fieldErrors: HostFaqError['fieldErrors'] = {};
  const unclaimed: string[] = [];
  for (const item of extractApiFieldErrors(err)) {
    const field = SERVER_FIELD_TO_FORM[item.field];
    if (field) fieldErrors[field] ??= item.message ?? invalid;
    else if (item.message) unclaimed.push(item.message);
  }

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  const message = unclaimed.length
    ? unclaimed.join(' - ')
    : hasFieldErrors ? null : apiMessage || generic;

  return { fieldErrors, message, errorCode, notFound };
}
