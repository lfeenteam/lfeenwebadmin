/**
 * Offer period on the Saudi calendar (BUG-4185).
 *
 * The API sends offerStartDate / offerEndDate as calendar days ("2026-12-16T00:00:00Z"),
 * and the core treats both days as whole Saudi days: the offer is live until the end of
 * its end day in Riyadh (DateOnly(end) >= KSA today). Reading the value as a UTC instant
 * made the last day show "ended" from 03:00 Riyadh and every day count one short.
 * Saudi Arabia has no DST, so Riyadh is a fixed +03:00.
 */
export interface OfferPeriodInput {
  offerStartDate?: string | null;
  offerEndDate?: string | null;
  isActive?: boolean | null;
  isExpired?: boolean | null;
}

export type OfferPeriodLabel =
  | { key: 'ended' | 'stopped' | 'noEnd' }
  | { key: 'startsIn' | 'daysLeft'; count: number };

const DAY_MS = 86_400_000;
const KSA_OFFSET_MS = 3 * 3_600_000;

/** "2026-12-16…" → that calendar day as a day number (only the date part is used). */
export function offerDay(value?: string | null): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Number.isNaN(t) ? null : t / DAY_MS;
}

/** Today's calendar day in Riyadh. */
export function ksaToday(now: number = Date.now()): number {
  return Math.floor((now + KSA_OFFSET_MS) / DAY_MS);
}

/** The instant a Saudi calendar day starts (00:00 Riyadh). */
const ksaDayStart = (day: number) => day * DAY_MS - KSA_OFFSET_MS;

/** How far through its period the offer is (0–100), from 00:00 of the start day to the end of the end day. */
export function offerPeriodPct(o: OfferPeriodInput, now: number = Date.now()): number {
  if (o.isExpired) return 100;
  const startDay = offerDay(o.offerStartDate), endDay = offerDay(o.offerEndDate);
  if (startDay === null || endDay === null || endDay < startDay) return 0;
  const start = ksaDayStart(startDay), end = ksaDayStart(endDay + 1);
  return Math.max(0, Math.min(100, ((now - start) / (end - start)) * 100));
}

/** "12 days left" / "Starts in 3 days" / "Ended" / "Stopped" / "No end date" — counted in Saudi days. */
export function offerPeriodLabel(o: OfferPeriodInput, now: number = Date.now()): OfferPeriodLabel {
  const today = ksaToday(now);
  const startDay = offerDay(o.offerStartDate), endDay = offerDay(o.offerEndDate);
  if (o.isExpired || (endDay !== null && today > endDay)) return { key: 'ended' };
  if (!o.isActive) return { key: 'stopped' };
  if (startDay !== null && startDay > today) return { key: 'startsIn', count: startDay - today };
  // The end day itself counts: on the last day one day is left.
  if (endDay !== null) return { key: 'daysLeft', count: endDay - today + 1 };
  return { key: 'noEnd' };
}
