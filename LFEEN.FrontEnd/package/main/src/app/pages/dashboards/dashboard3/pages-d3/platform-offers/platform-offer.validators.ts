import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/** Limits shared with the backend validator (CreatePlatformOfferCommand). */
export const OFFER_LIMITS = {
  nameMax: 100,
  descriptionMax: 1000,
  codeMax: 50,
  // BUG-4037: OfferTerm.TermAr/TermEn = nvarchar(1000), OfferCustomMessage.MessageAr/MessageEn = nvarchar(500).
  termMax: 1000,
  messageMax: 500,
  percentMax: 100,
  amountMax: 1_000_000,
  maxYearsAhead: 2,
  // Day/usage/order fields are int on the server; values past int range fail model binding.
  stayDaysMax: 365,
  arrivalDaysMax: 730,
  usageMax: 1_000_000,
  orderMax: 9999,
} as const;

export const OFFER_DAYS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

/**
 * The API stores days as numbers (0 = Sunday … 6 = Saturday) or "All" (BUG-3955);
 * the form works with the day names in OFFER_DAYS.
 */
const API_DAY_NUMBER: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export const ALL_DAYS = 'All';

/** "1" / "6,0" → "Mon" / "Sat,Sun" in week order; "All", empty or null → "" (every day). Names pass through. */
export function daysFromApi(value: unknown): string {
  if (empty(value)) return '';
  const tokens = String(value).split(',').map((p) => p.trim()).filter(Boolean);
  if (tokens.some((t) => t.toLowerCase() === ALL_DAYS.toLowerCase())) return '';
  const picked = new Set<string>();
  const unknown: string[] = [];
  tokens.forEach((t) => {
    const byNumber = /^\d+$/.test(t)
      ? Object.keys(API_DAY_NUMBER).find((d) => API_DAY_NUMBER[d] === Number(t))
      : undefined;
    const day = byNumber ?? OFFER_DAYS.find((d) => d.toLowerCase() === t.toLowerCase());
    day ? picked.add(day) : unknown.push(t);
  });
  // An unknown token stays so the validator flags it instead of silently dropping the rule.
  return [...OFFER_DAYS.filter((d) => picked.has(d)), ...unknown].join(',');
}

/** "Sat,Sun" → "6,0"; no day picked → "All". */
export function daysToApi(value: unknown): string {
  const days = String(value ?? '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  const numbers = OFFER_DAYS.filter((d) => days.includes(d.toLowerCase())).map((d) => API_DAY_NUMBER[d]);
  return numbers.length ? numbers.join(',') : ALL_DAYS;
}

/** Offer ids are positive whole numbers; anything else in the URL can't be an offer (BUG-2991). */
export const isOfferId = (id: number | undefined): id is number =>
  Number.isSafeInteger(id) && (id as number) > 0;

const CODE_RE = /^[A-Za-z0-9_-]+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const empty = (v: unknown) => v === null || v === undefined || v === '';

/** Parses the form's local "YYYY-MM-DD" / "YYYY-MM-DDTHH:mm" strings. */
export function parseLocal(v: unknown): Date | null {
  if (empty(v)) return null;
  const s = String(v);
  const d = new Date(s.length === 10 ? `${s}T00:00` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The coupon code as the API stores and matches it: trimmed and upper-cased
 * (BUG-0900), so "abc " and "ABC" are the same code everywhere.
 */
export function normalizeOfferCode(v: unknown): string {
  return String(v ?? '').trim().toUpperCase();
}

export const offerCodeValidator: ValidatorFn = (c) =>
  empty(c.value) || CODE_RE.test(normalizeOfferCode(c.value))
    ? null
    : { codePattern: true };

/**
 * Text made only of spaces counts as missing (BUG-0900): reported as `required`
 * so it shows the same "required" message and the row errors already in place.
 */
export const notBlankValidator: ValidatorFn = (c) =>
  typeof c.value === 'string' && c.value.length > 0 && !c.value.trim()
    ? { required: true }
    : null;

export const timeValidator: ValidatorFn = (c) =>
  empty(c.value) || TIME_RE.test(String(c.value)) ? null : { time: true };

/** "22:00:00" / "22:00" → "22:00" (what the time picker and labels use); '' when empty. */
export function toHhmm(v: unknown): string {
  return empty(v) ? '' : String(v).slice(0, 5);
}

/**
 * "22:00" → "22:00:00" for the API. Happy hour is Riyadh wall-clock time, sent as the
 * admin picked it — never shifted to UTC.
 */
export function toApiTime(v: unknown): string {
  const hhmm = toHhmm(v);
  return /^\d{2}:\d{2}$/.test(hhmm) ? `${hhmm}:00` : String(v ?? '');
}

/**
 * The happy hour window when both ends are set and differ. A start after the end
 * (22:00–02:00) runs past midnight into the next day.
 */
export function happyHourWindow(
  start: unknown,
  end: unknown,
): { start: string; end: string; overnight: boolean } | null {
  const s = toHhmm(start);
  const e = toHhmm(end);
  if (!s || !e || s === e) return null;
  return { start: s, end: e, overnight: s > e };
}

/**
 * Comma separated list of known day names, e.g. "Sat,Sun". The form holds names only:
 * patch() converts the API's numbers in and cleanValue() converts back (daysFromApi / daysToApi).
 */
export const daysOfWeekValidator: ValidatorFn = (c) => {
  if (empty(c.value)) return null;
  const parts = String(c.value).split(',').map((p) => p.trim());
  const known = OFFER_DAYS.map((d) => d.toLowerCase());
  return parts.every((p) => known.includes(p.toLowerCase()))
    ? null
    : { days: true };
};

/** Max depends on the discount type: 100 for a percentage, 1,000,000 otherwise. */
export const discountValueMaxValidator: ValidatorFn = (c) => {
  const type = c.parent?.get('discountType')?.value;
  const v = Number(c.value);
  if (empty(c.value) || Number.isNaN(v)) return null;
  const max =
    type === 'Percentage' ? OFFER_LIMITS.percentMax : OFFER_LIMITS.amountMax;
  return v > max ? { maxValue: { max } } : null;
};

/**
 * Cross-field rules for the whole offer form. Errors are returned as
 * `{ fields: { <controlName>: <errorKey> } }` so the template can show each
 * one under the field it belongs to.
 */
/** The expiration policy and total usage limit an offer was loaded with (edit only). */
export interface LoadedExpiration {
  policy: string | null;
  maxTotalUsage: number | null;
}

export function offerFormValidator(
  isCreate: () => boolean,
  loadedExpiration: () => LoadedExpiration | null = () => null,
): ValidatorFn {
  return (g: AbstractControl): ValidationErrors | null => {
    const v = g.value;
    const fields: Record<string, string> = {};
    const num = (x: unknown) => (empty(x) ? null : Number(x));

    const start = parseLocal(v.offerStartDate);
    const end = parseLocal(v.offerEndDate);
    const now = new Date();
    const maxDate = new Date(now);
    maxDate.setFullYear(maxDate.getFullYear() + OFFER_LIMITS.maxYearsAhead);
    // A day the admin picks can't be in the past: every date on create, and on edit only
    // a date changed in this edit — a running offer whose start has passed stays savable.
    const today = todayDay();
    const picked = (name: string) => isCreate() || !!g.get(name)?.dirty;
    const pastDay = (name: string) => picked(name) && !!dayOf(v[name]) && dayOf(v[name]) < today;
    if (start && end && end <= start) fields['offerEndDate'] = 'endBeforeStart';
    else if (end && isCreate() && end < now) fields['offerEndDate'] = 'endInPast';
    // On edit the end may move to today (to stop the offer), not to an earlier day.
    else if (pastDay('offerEndDate')) fields['offerEndDate'] = 'endInPast';
    else if (end && end > maxDate) fields['offerEndDate'] = 'tooFar';
    if (pastDay('offerStartDate')) fields['offerStartDate'] = 'startInPast';
    else if (start && start > maxDate) fields['offerStartDate'] = 'tooFar';

    const stayStart = parseLocal(v.stayStartDate);
    const stayEnd = parseLocal(v.stayEndDate);
    if (stayStart && stayEnd && stayEnd <= stayStart)
      fields['stayEndDate'] = 'endBeforeStart';
    else if (pastDay('stayEndDate')) fields['stayEndDate'] = 'endInPast';
    if (pastDay('stayStartDate')) fields['stayStartDate'] = 'startInPast';

    // Same rules as the API, reported on HappyHourStart like it does. Start > end is
    // allowed: the window crosses midnight.
    const hhStart = toHhmm(v.happyHourStart);
    const hhEnd = toHhmm(v.happyHourEnd);
    if (!hhStart !== !hhEnd) fields['happyHourStart'] = 'happyHourBoth';
    else if (hhStart && hhStart === hhEnd) fields['happyHourStart'] = 'happyHourSame';

    const minStay = num(v.minStayDays);
    const maxStay = num(v.maxStayDays);
    if (minStay !== null && maxStay !== null && minStay > maxStay)
      fields['maxStayDays'] = 'minGtMax';

    const total = num(v.maxTotalUsage);
    const daily = num(v.maxDailyUsage);
    if (total !== null && daily !== null && daily > total)
      fields['maxDailyUsage'] = 'dailyGtTotal';

    const userTotal = num(v.maxTotalUsagePerUser);
    const userDaily = num(v.maxDailyUsagePerUser);
    if (userTotal !== null && userDaily !== null && userDaily > userTotal)
      fields['maxDailyUsagePerUser'] = 'dailyGtTotal';
    if (userTotal !== null && total !== null && userTotal > total)
      fields['maxTotalUsagePerUser'] = 'userGtTotal';

    // BUG-3660: same rule as the API — a policy that ends by usage needs a total limit
    // above zero. Shown on both the policy and the limit, so the admin sees either fix.
    // BUG-3736: an older offer saved with this pair (e.g. WhicheverFirst and no limit)
    // stays savable while the admin leaves both as they were loaded.
    const endsByUsage =
      v.expirationPolicy === 'ByUsageLimit' || v.expirationPolicy === 'WhicheverFirst';
    const loaded = isCreate() ? null : loadedExpiration();
    const keepsLoaded =
      !!loaded &&
      (v.expirationPolicy ?? null) === loaded.policy &&
      total === loaded.maxTotalUsage;
    if (endsByUsage && !keepsLoaded && !(total !== null && total > 0)) {
      fields['expirationPolicy'] = 'usageLimitRequired';
      fields['maxTotalUsage'] = 'usageLimitRequired';
    }

    if (
      v.appliedTo === 'SpecificUnits' &&
      !(Array.isArray(v.unitIds) && v.unitIds.length)
    )
      fields['unitIds'] = 'unitsRequired';

    return Object.keys(fields).length ? { fields } : null;
  };
}

/**
 * The calendar day ("YYYY-MM-DD") of a form date value, or '' when it isn't one.
 * Accepts "YYYY-MM-DD", "YYYY-MM-DDTHH:mm" and the API's "YYYY-MM-DDTHH:mm:ss".
 */
export function dayOf(v: unknown): string {
  if (empty(v)) return '';
  const day = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && parseLocal(day) ? day : '';
}

/** Today's local calendar day, "YYYY-MM-DD". */
export function todayDay(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Exclusion row (BUG-4170): whole days with both ends included, as the API applies it
 * (OfferExclusionPeriodRules) — the same day for start and end excludes one night.
 * The end can't be before the start, and both days must fall inside the offer's days.
 * Times are ignored, so the offer's start/end hour never rejects a day it covers.
 *
 * A day the admin picks can't be in the past. Only a new row or a day changed in this
 * edit is checked, so a saved period that has since passed doesn't block saving the offer.
 */
export const exclusionRowValidator: ValidatorFn = (row) => {
  const startCtrl = row.get('startDate');
  const endCtrl = row.get('endDate');
  const s = dayOf(startCtrl?.value);
  const e = dayOf(endCtrl?.value);
  if (!s || !e) return null;
  if (e < s) return { exclusionRange: true };
  const isNew = empty(row.get('id')?.value);
  const today = todayDay();
  if (
    ((isNew || startCtrl?.dirty) && s < today) ||
    ((isNew || endCtrl?.dirty) && e < today)
  )
    return { exclusionPast: true };
  const form = row.parent?.parent;
  const offerStart = dayOf(form?.get('offerStartDate')?.value);
  const offerEnd = dayOf(form?.get('offerEndDate')?.value);
  if ((offerStart && s < offerStart) || (offerEnd && e > offerEnd))
    return { exclusionOutside: true };
  return null;
};
