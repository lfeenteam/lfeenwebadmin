import { TranslateService } from '@ngx-translate/core';
import { RIDE_TRIP_LIVE_STATUSES } from '../../interfaces/ride-trips.model';

/** TAS-3596: display helpers shared by the trips list and the trip page. */

/** Our translation of a status; the server's statusText, then the key, when we have none. */
export function rideTripStatusLabel(translate: TranslateService, key: string, text?: string | null): string {
  const id = `d3.ride.trips.status.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : text || key;
}

/**
 * The status badge's colour, the same palette as the bookings page's status badges: waiting =
 * yellow, assigned = purple, captain on the way / arrived = amber, in progress = blue, completed =
 * green, cancelled / no-show / emergency end = red (the emergency end keeps a diamond), no captain /
 * expired = grey.
 */
export function rideTripStatusTone(key: string): string {
  switch (key) {
    case 'requested':
    case 'searching': return 'is-waiting';
    case 'assigned': return 'is-assigned';
    case 'arriving':
    case 'arrived': return 'is-arriving';
    case 'in_progress': return 'is-running';
    case 'completed': return 'is-done';
    case 'cancelled':
    case 'no_show': return 'is-bad';
    case 'emergency_ended': return 'is-emergency';
    default: return RIDE_TRIP_LIVE_STATUSES.includes(key) ? 'is-waiting' : 'is-ended';
  }
}

/**
 * A fixed value in words (payment method, who acted, offer result, rating tag); the key itself
 * when it has no translation. Categories are NOT here: their names come from the categories list
 * (rideCategoryName), since admins add new ones.
 */
export function rideTripText(translate: TranslateService, group: 'payment' | 'actor' | 'offer' | 'tag', key: string | null): string {
  if (!key) return '—';
  const id = `d3.ride.trips.${group}.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** A reason key from the API ("changed_mind"); free text (an emergency end's reason) never matches. */
const REASON_KEY = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/**
 * BUG-4663: why a trip ended or changed status, in words. The API sends a key for the app's fixed
 * reasons (changed_mind, waited_too_long, destination_changed…) and the admin's own words for an
 * emergency end. A key we translate becomes words; anything else — free text, or a key we have no
 * translation for yet — shows exactly as sent (no underscore rewriting, so free text stays intact).
 */
export function rideTripReason(translate: TranslateService, reason: string | null | undefined): string {
  const value = (reason ?? '').trim();
  if (!value || !REASON_KEY.test(value)) return reason ?? '';
  const id = `d3.ride.trips.reasons.${value}`;
  const t = translate.instant(id);
  return typeof t === 'string' && t !== id ? t : reason!;
}

function locale(translate: TranslateService): string {
  return translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
}

/** Riyadh time of a UTC moment: "10:42 ص", the day ("Today" / "Yesterday" / "18 Dec") and the full date. */
export function rideTripTime(translate: TranslateService, utc: string | null, today: string): { time: string; day: string; full: string } {
  const t = Date.parse(utc ?? '');
  if (Number.isNaN(t)) return { time: '—', day: '', full: '' };
  const d = new Date(t);
  const lang = locale(translate);
  const riyadhDay = new Date(t + 3 * 3600_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  // TAS-3892: 12-hour clock in both languages. en-GB alone is 24-hour without a leading zero, so
  // 01:01 showed as "1:01" next to "13:44" and read as 1 PM; Arabic already showed "1:01 ص".
  const time = new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Riyadh' }).format(d);
  const day = riyadhDay === today
    ? translate.instant('d3.ride.trips.time.today')
    : riyadhDay === yesterday
      ? translate.instant('d3.ride.trips.time.yesterday')
      : new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'Asia/Riyadh' }).format(d);
  const full = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', hour12: true, timeZone: 'Asia/Riyadh' }).format(d);
  return { time, day, full };
}

/** Seconds as "4 min" / "45 sec". */
export function rideTripDuration(translate: TranslateService, seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '';
  return seconds < 60
    ? translate.instant('d3.ride.trips.duration.seconds', { n: Math.max(0, Math.round(seconds)) })
    : translate.instant('d3.ride.trips.duration.minutes', { n: Math.round(seconds / 60) });
}

/** Meters as "1.2 km" / "800 m". */
export function rideTripDistance(translate: TranslateService, meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return '';
  return meters < 1000
    ? translate.instant('d3.ride.trips.distance.meters', { n: Math.round(meters) })
    : translate.instant('d3.ride.trips.distance.km', { n: (Math.round(meters / 100) / 10).toLocaleString('en-US') });
}
