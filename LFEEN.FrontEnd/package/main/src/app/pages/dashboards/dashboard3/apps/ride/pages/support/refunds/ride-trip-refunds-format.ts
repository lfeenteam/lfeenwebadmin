import { TranslateService } from '@ngx-translate/core';
import { RideTripRefund, RideTripRefundStatus } from '../../../interfaces/ride-trip-refunds.model';
import { refundNotSent } from '../../../utils/ride-trip-refunds-normalize';

/** TAS-4090: display helpers shared by the refunds tab and one refund's page. */

export type RideTripRefundTextGroup = 'status' | 'filters' | 'reason' | 'rejection' | 'method' | 'failure';

/** A fixed value in words; the key itself (underscores as spaces) when untranslated. */
export function rideTripRefundText(translate: TranslateService, group: RideTripRefundTextGroup, key: string | null | undefined): string {
  if (!key) return '—';
  const id = `d3.ride.support.refunds.${group}.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** The status the row shows: an approved refund that wasn't sent reads as "not sent". */
export function rideTripRefundShownStatus(r: Pick<RideTripRefund, 'statusKey' | 'failureCode'>): RideTripRefundStatus {
  return refundNotSent(r) ? 'failed' : r.statusKey;
}

/** The admin responsible now: the confirmer, else whoever decided, else whoever took it. */
export function rideTripRefundOwner(r: RideTripRefund): string | null {
  return r.confirmedBy || r.decidedBy || r.takenBy || null;
}

/** Halalas → "12.50" (Latin digits, as elsewhere in Ride); '—' when unknown. */
export function rideRefundAmount(h: number | null | undefined): string {
  return h === null || h === undefined ? '—' : (h / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
