import { TranslateService } from '@ngx-translate/core';
import { RidePaymentPeriod, RideReconciliationPeriod } from '../../interfaces/ride-payments.model';
import { shiftDay } from '../../utils/ride-trips-normalize';

/** TAS-3725: labels, tones and periods shared by the payments pages. */

/** The pill tone of a payment's status in Ride. */
export function paymentTone(statusKey: string): 'is-ok' | 'is-warn' | 'is-bad' | '' {
  return statusKey === 'paid' ? 'is-ok' : statusKey === 'pending' ? 'is-warn' : statusKey === 'failed' ? 'is-bad' : '';
}

/** The pill tone of an intent's status at Lfeen Payments. */
export function gatewayTone(status: string | null | undefined): 'is-ok' | 'is-warn' | 'is-bad' | '' {
  if (!status) return '';
  if (status === 'succeeded') return 'is-ok';
  if (status === 'failed') return 'is-bad';
  if (status === 'canceled' || status === 'expired') return '';
  return 'is-warn';
}

/**
 * The admin's label for a key under d3.ride.payments.<group>; else the server's text (`fallback`), else the
 * key itself (an intent status Lfeen Payments adds later still shows, as its raw key).
 */
export function paymentText(translate: TranslateService, group: string, key: string | null | undefined, fallback?: string | null): string {
  if (key) {
    const path = `d3.ride.payments.${group}.${key}`;
    const t = translate.instant(path);
    if (t && t !== path) return t;
  }
  return fallback || key || '—';
}

/** The list period as Riyadh days; `all` = no period (both null). */
export function paymentPeriodRange(period: RidePaymentPeriod, today: string): { from: string | null; to: string | null } {
  switch (period) {
    case 'today': return { from: today, to: today };
    case 'week': return { from: shiftDay(today, -6), to: today };
    case 'month': return { from: shiftDay(today, -29), to: today };
    default: return { from: null, to: null };
  }
}

/** The reconciliation window as Riyadh days. */
export function reconciliationRange(period: RideReconciliationPeriod, today: string): { from: string; to: string } {
  switch (period) {
    case 'yesterday': {
      const d = shiftDay(today, -1);
      return { from: d, to: d };
    }
    case 'week': return { from: shiftDay(today, -6), to: today };
    case 'month': return { from: shiftDay(today, -29), to: today };
    default: return { from: today, to: today };
  }
}

/** A gateway id shortened for a table cell: pi_8f21a6…c90. The full id stays in the title / details. */
export function shortIntent(id: string | null | undefined): string {
  if (!id) return '—';
  return id.length > 16 ? `${id.slice(0, 9)}…${id.slice(-4)}` : id;
}

/** "/ar/d3/ride/payments/…" → "/ar/d3/ride": the Ride root of the current URL (keeps the language prefix). */
export function rideRoot(url: string): string {
  const path = url.split(/[?#]/)[0];
  const i = path.indexOf('/ride/');
  return i >= 0 ? path.slice(0, i + 5) : path.replace(/\/ride$/, '') + '/ride';
}

/** "/ar/d3/ride/…" → "/ar/d3": where Core's own pages (Lfeen Payments) live. */
export function d3Root(url: string): string {
  return rideRoot(url).replace(/\/ride$/, '');
}
