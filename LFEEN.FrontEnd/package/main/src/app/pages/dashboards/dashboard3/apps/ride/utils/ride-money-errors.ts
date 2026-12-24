import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';

/**
 * TAS-3709: where an error from the money relay shows. A field's own error sits under that field;
 * `page` errors replace the page (forbidden / unavailable / not found); the rest sit above the
 * form's buttons. `serverMessage` is the API's own text where it is meant to be shown as is
 * (RIDER_DEBT_BELOW_PAID: «دفع الراكب 10.00 ر.س من هذا الدين…»).
 */
export type RideMoneyErrorTarget =
  | 'amount' | 'note' | 'limits' | 'zone' | 'category' | 'effectiveFrom' | 'feeValues'
  | 'notDisputed' | 'conflict' | 'notFound' | 'notRegistered' | 'filter'
  | 'forbidden' | 'unavailable' | 'network' | 'general';

export interface RideMoneyError {
  target: RideMoneyErrorTarget;
  /** Translation key (d3.ride.money.errors.*). */
  messageKey: string;
  errorCode: string | null;
  status: number;
  serverMessage: string | null;
  /** RIDER_DEBT_BELOW_PAID: what the rider already paid. */
  paidHalalas: number | null;
}

const BY_CODE: Record<string, { target: RideMoneyErrorTarget; key: string }> = {
  RIDE_ADMIN_NOT_CONFIGURED: { target: 'unavailable', key: 'unavailable' },
  MONEY_FILTER_INVALID: { target: 'filter', key: 'filterInvalid' },
  DEBT_LIMIT_VALUE_INVALID: { target: 'limits', key: 'limitInvalid' },
  ZONE_NOT_FOUND: { target: 'zone', key: 'zoneNotFound' },
  CATEGORY_NOT_FOUND: { target: 'category', key: 'categoryNotFound' },
  DRIVER_REGISTRATION_NOT_STARTED: { target: 'notRegistered', key: 'notRegistered' },
  DRIVER_LEDGER_VALUE_INVALID: { target: 'amount', key: 'amountInvalid' },
  DRIVER_LEDGER_NOTE_REQUIRED: { target: 'note', key: 'noteRequired' },
  RIDER_DEBT_NOT_FOUND: { target: 'notFound', key: 'debtNotFound' },
  RIDER_DEBT_AMOUNT_INVALID: { target: 'amount', key: 'debtAmountInvalid' },
  RIDER_DEBT_NOT_DISPUTED: { target: 'notDisputed', key: 'notDisputed' },
  RIDER_DEBT_BELOW_PAID: { target: 'amount', key: 'belowPaid' },
  TRIP_FEE_RULE_VALUE_INVALID: { target: 'feeValues', key: 'feeValueInvalid' },
  TRIP_FEE_RULE_EFFECTIVE_FROM_INVALID: { target: 'effectiveFrom', key: 'effectiveFromInvalid' },
  TRIP_FEE_RULE_VERSION_CONFLICT: { target: 'conflict', key: 'versionConflict' },
};

export function parseRideMoneyError(err: unknown): RideMoneyError {
  const http = err instanceof HttpErrorResponse ? err : null;
  const status = http?.status ?? 0;
  const body: any = http?.error && typeof http.error === 'object' ? http.error : null;
  const errorCode = typeof body?.errorCode === 'string' && body.errorCode ? body.errorCode : null;
  const message = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : null;
  const paid = Number(body?.data?.paidHalalas);
  const make = (target: RideMoneyErrorTarget, key: string, showServer = false): RideMoneyError => ({
    target,
    messageKey: `d3.ride.money.errors.${key}`,
    errorCode,
    status,
    serverMessage: showServer ? message : null,
    paidHalalas: Number.isFinite(paid) ? paid : null,
  });

  const known = errorCode ? BY_CODE[errorCode] : undefined;
  if (known) return make(known.target, known.key, errorCode === 'RIDER_DEBT_BELOW_PAID');
  if (status === 403) return make('forbidden', 'forbidden');
  if (status === 404) return make('notFound', 'notFound');
  if (status === 409) return make('conflict', 'conflict');
  if (status === 0) return make('network', 'network');
  return make('general', 'general');
}

/** The text to show: the server's own message where meant (BELOW_PAID), else the translation. */
export function rideMoneyErrorText(translate: TranslateService, e: RideMoneyError): string {
  return e.serverMessage || translate.instant(e.messageKey);
}

/** Page states a load error turns into. */
export type RideMoneyPageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'notFound' | 'notRegistered' | 'error';

export function pageStatusOf(e: RideMoneyError): RideMoneyPageStatus {
  switch (e.target) {
    case 'forbidden': return 'forbidden';
    case 'unavailable': return 'unavailable';
    case 'notFound': return 'notFound';
    case 'notRegistered': return 'notRegistered';
    default: return 'error';
  }
}
