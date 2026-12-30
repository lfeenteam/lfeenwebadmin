/**
 * Dates read from the URL (a shared or hand-edited link). Only a real calendar day in
 * yyyy-mm-dd form is kept — ?checkIn=2026-13-45 or abc would otherwise reach the API
 * and come back as a 400 that Retry can't get past (BUG-5272).
 */

/** A real calendar day as yyyy-mm-dd (2026-02-30 and 2026-13-45 are rejected). */
export function isValidDayParam(v: string | null | undefined): v is string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * A from/to pair from the URL: an invalid day is dropped ('' = no filter) and a reversed
 * range is swapped, like the other admin lists do with ?from= / ?to=.
 */
export function readDayRangeParams(
  from: string | null | undefined,
  to: string | null | undefined,
): { from: string; to: string } {
  let a = isValidDayParam(from) ? from : '';
  let b = isValidDayParam(to) ? to : '';
  if (a && b && b < a) [a, b] = [b, a];
  return { from: a, to: b };
}
