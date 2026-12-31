import { TranslateService } from '@ngx-translate/core';
import { RIDE_SAFETY_RULES } from '../../interfaces/ride-safety.model';

/** TAS-3659: display helpers shared by the SOS list and the SOS report page. */

/** A fixed value in words (role, status, location source, outcome, driver reason, actor); the key itself when untranslated. */
export function rideSafetyText(
  translate: TranslateService,
  group: 'role' | 'status' | 'source' | 'outcome' | 'outcomeHint' | 'driverReason' | 'detail.actor' | 'detail.actorLabel',
  key: string | null | undefined,
): string {
  if (!key) return '—';
  const id = `d3.ride.safety.${group}.${key}`;
  const t = translate.instant(id);
  return t !== id ? t : key.replace(/_/g, ' ');
}

/** How long since a moment: "04:12" under an hour, "1 h 05 min" after. '' when unknown. */
export function rideSafetyWait(translate: TranslateService, fromUtc: string | null, toMs: number): string {
  const t = Date.parse(fromUtc ?? '');
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((toMs - t) / 1000));
  const m = Math.floor(s / 60);
  if (m >= 60) return translate.instant('d3.ride.safety.waitLong', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') });
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const LIMIT_MS = RIDE_SAFETY_RULES.unacknowledgedMinutes * 60_000;

/** How much of the acknowledgement window an open report has used (0–100), and whether it ran out. */
export function rideSafetyWindow(fromUtc: string | null, nowMs: number): { pct: number; over: boolean } {
  const t = Date.parse(fromUtc ?? '');
  if (Number.isNaN(t)) return { pct: 0, over: false };
  const ms = Math.max(0, nowMs - t);
  return { pct: Math.min(100, (ms / LIMIT_MS) * 100), over: ms >= LIMIT_MS };
}

/**
 * The last alert's error in words (codes such as WEBHOOK_NOT_SET); a generic line for unknown ones.
 * BUG-5286: once the alerts stopped (acknowledged or closed, no next alert) the generic line no
 * longer promises an automatic retry.
 */
export function rideSafetyAlertError(translate: TranslateService, code: string | null, stopped = false): string {
  if (!code) return '';
  const id = `d3.ride.safety.alertError.${code}`;
  const t = translate.instant(id);
  if (t !== id) return t;
  return translate.instant(stopped ? 'd3.ride.safety.alertError.stopped' : 'd3.ride.safety.alertError.default');
}

/** First letters of a name (two words at most), for the reporter's avatar. */
export function rideSafetyInitials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '؟';
  return words.slice(0, 2).map((w) => w.replace(/^ال(?=\S{2,})/, '').charAt(0)).join(' ');
}
