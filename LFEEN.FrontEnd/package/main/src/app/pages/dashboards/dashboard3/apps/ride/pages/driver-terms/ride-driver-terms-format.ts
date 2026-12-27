import { TranslateService } from '@ngx-translate/core';
import {
  RIDE_DRIVER_TERMS_FIELDS, RIDE_DRIVER_TERMS_RULES, RideDriverTermsBody, RideDriverTermsField, RideDriverTermsSummary,
} from '../../interfaces/ride-driver-terms.model';

/** Why a field can't be sent yet (the API's own rules, checked first): its translation key's last part. */
export type RideDriverTermsFieldIssue = 'titleRequired' | 'titleTooLong' | 'bodyRequired' | 'bodyTooLong';

/** The four fields as they are sent: trimmed (a body keeps its inner line breaks). */
export function trimDriverTermsBody(b: RideDriverTermsBody): RideDriverTermsBody {
  return { titleAr: b.titleAr.trim(), titleEn: b.titleEn.trim(), bodyAr: b.bodyAr.trim(), bodyEn: b.bodyEn.trim() };
}

/** Each field's problem, if any: all four are required; title ≤ 200, body ≤ 50,000 (after trimming). */
export function checkDriverTermsBody(b: RideDriverTermsBody): Partial<Record<RideDriverTermsField, RideDriverTermsFieldIssue>> {
  const t = trimDriverTermsBody(b);
  const out: Partial<Record<RideDriverTermsField, RideDriverTermsFieldIssue>> = {};
  for (const f of RIDE_DRIVER_TERMS_FIELDS) {
    const isTitle = f.startsWith('title');
    const max = isTitle ? RIDE_DRIVER_TERMS_RULES.titleMax : RIDE_DRIVER_TERMS_RULES.bodyMax;
    if (!t[f]) out[f] = isTitle ? 'titleRequired' : 'bodyRequired';
    else if (t[f].length > max) out[f] = isTitle ? 'titleTooLong' : 'bodyTooLong';
  }
  return out;
}

export function sameDriverTermsBody(a: RideDriverTermsBody, b: RideDriverTermsBody): boolean {
  const x = trimDriverTermsBody(a);
  const y = trimDriverTermsBody(b);
  return RIDE_DRIVER_TERMS_FIELDS.every((f) => x[f] === y[f]);
}

/** The version in force: the newest published one (0 when none is published). */
export function currentTermsVersion(list: RideDriverTermsSummary[]): number {
  return list.reduce((m, v) => (v.isPublished && v.version > m ? v.version : m), 0);
}

/** The draft being written (the newest unpublished version), if any. */
export function draftTermsVersion(list: RideDriverTermsSummary[]): RideDriverTermsSummary | null {
  return list.filter((v) => !v.isPublished).sort((a, b) => b.version - a.version)[0] ?? null;
}

/** in force / earlier / draft. */
export function termsState(v: Pick<RideDriverTermsSummary, 'version' | 'isPublished'>, current: number): 'current' | 'previous' | 'draft' {
  if (!v.isPublished) return 'draft';
  return v.version === current ? 'current' : 'previous';
}

/** The pages' own address (…/d3/ride/captain-terms), from any of them. */
export function termsBaseUrl(url: string): string {
  const path = url.split(/[?#]/)[0];
  const i = path.indexOf('/captain-terms');
  return i >= 0 ? path.slice(0, i + '/captain-terms'.length) : '/d3/ride/captain-terms';
}

/** A version number from the route (a whole number ≥ 1), else null. */
export function readTermsVersion(v: unknown): number | null {
  const n = Number(v);
  return typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** The title in the page's language: English on /en (Arabic when it is empty), Arabic otherwise; '—' when both are empty. */
export function termsTitle(translate: TranslateService, t: Pick<RideDriverTermsBody, 'titleAr' | 'titleEn'>): string {
  const ar = t.titleAr?.trim() ?? '';
  const en = t.titleEn?.trim() ?? '';
  return (translate.currentLang === 'en' ? en || ar : ar || en) || '—';
}

/** "20 ديسمبر 2026" in Riyadh time; '—' when missing. */
export function termsDate(translate: TranslateService, utc: string | null): string {
  const t = Date.parse(utc ?? '');
  if (Number.isNaN(t)) return '—';
  const lang = translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
}

/** "1:30 م" in Riyadh time; '' when missing. */
export function termsTime(translate: TranslateService, utc: string | null): string {
  const t = Date.parse(utc ?? '');
  if (Number.isNaN(t)) return '';
  const lang = translate.currentLang === 'en' ? 'en-GB' : 'ar-u-nu-latn';
  return new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(t));
}

/** Share of a whole, 0–100, rounded (0 when the whole is 0). */
export function termsPercent(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, Math.max(0, Math.round((part / whole) * 100))) : 0;
}
