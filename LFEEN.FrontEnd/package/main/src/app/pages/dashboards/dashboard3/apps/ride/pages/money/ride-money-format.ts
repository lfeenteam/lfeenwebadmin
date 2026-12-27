import { TranslateService } from '@ngx-translate/core';
import { halalasToRiyals } from '../../utils/ride-money-normalize';

/** TAS-3709: labels and tones shared by the money pages. */

/** The pill tone of a captain's debt status. */
export function driverDebtTone(statusKey: string): 'is-ok' | 'is-warn' | 'is-bad' {
  return statusKey === 'warning' ? 'is-warn' : statusKey === 'cash_blocked' || statusKey === 'online_blocked' ? 'is-bad' : 'is-ok';
}

/** The pill tone of a rider debt's status. */
export function riderDebtTone(statusKey: string): 'is-ok' | 'is-warn' | 'is-bad' | 'is-info' | '' {
  return statusKey === 'open' ? 'is-warn' : statusKey === 'disputed' ? 'is-info' : statusKey === 'paid' ? 'is-ok' : '';
}

/**
 * The admin's label for a key. BUG-5056: the server's text (`fallback`) is written for the captain or
 * the rider, so it shows only for a key the admin has no translation for; then the key itself.
 */
export function moneyText(translate: TranslateService, group: string, key: string | null | undefined, fallback?: string | null): string {
  if (key) {
    const path = `d3.ride.money.${group}.${key}`;
    const t = translate.instant(path);
    if (t && t !== path) return t;
  }
  return fallback || key || '—';
}

/** Ledger entry icon and tone, by kind (and by sign for an adjustment). */
export function ledgerKindLook(kindKey: string, amountHalalas: number): { icon: string; tone: 'is-neg' | 'is-pos' | 'is-neutral' } {
  const icons: Record<string, string> = {
    cash_trip_commission: 'cash',
    waiting_fee_share: 'hourglass',
    rider_debt_paid: 'receipt',
    driver_payment: 'download',
    adjustment: 'arrows-exchange',
    card_trip_net: 'credit-card',
  };
  const tone = amountHalalas < 0 ? 'is-neg' : amountHalalas > 0 ? 'is-pos' : 'is-neutral';
  return { icon: icons[kindKey] ?? 'arrows-exchange', tone };
}

export const sar = halalasToRiyals;

/** TAS-3710: a zone's name in the page's language, or its code when the zones list isn't readable. */
export function zoneLabel(
  translate: TranslateService,
  zones: readonly { code: string; nameAr: string | null; nameEn: string | null }[],
  code: string | null | undefined,
): string {
  if (!code) return '—';
  const z = zones.find((o) => o.code === code);
  return (translate.currentLang === 'en' ? z?.nameEn : z?.nameAr) || z?.nameAr || code;
}

/** TAS-3710: a date (no time) in Riyadh time, or '—'. */
export function moneyDay(translate: TranslateService, utc: string | null | undefined): string {
  if (!utc) return '—';
  const t = Date.parse(utc);
  if (Number.isNaN(t)) return '—';
  const lang = translate.currentLang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
}
