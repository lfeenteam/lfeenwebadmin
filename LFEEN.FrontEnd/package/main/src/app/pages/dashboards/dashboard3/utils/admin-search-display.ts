import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AdminSearchItem } from '../interfaces/admin-search.model';
import { normalizeSearchText } from './search-text.util';

/**
 * The status badge of a result, or null when there's none to add: for some types the server's
 * status is the same text the subtitle already shows, and showing it twice is just noise.
 */
export function displayStatus(item: Pick<AdminSearchItem, 'status' | 'subtitle'>): string | null {
  const status = item.status?.trim();
  if (!status) return null;
  const subtitle = normalizeSearchText(item.subtitle);
  return subtitle && subtitle.includes(normalizeSearchText(status)) ? null : status;
}

/** A date-only or date-time ISO string ("2026-12-02", "2026-12-02T00:00:00Z"). */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * The short line on a result's end. A raw ISO date (bookings send the arrival date) becomes
 * "2 ديسمبر 2026" / "December 2, 2026"; anything else is shown as the server sent it.
 */
export function displayMeta(meta: string | null | undefined, lang: string): string | null {
  const value = meta?.trim();
  if (!value) return null;
  if (!ISO_DATE.test(value)) return value;
  // A calendar date (an arrival day) has no time zone: shown as is, never shifted a day.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(`${value}T00:00:00Z`);
    return isNaN(d.getTime())
      ? value
      : d.toLocaleDateString(appLocale(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  return formatApiDateLocal(value, lang) ?? value;
}
