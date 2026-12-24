import {
  RIDE_MISMATCH_ITEMS, RideDriverMismatchSummary, RideMismatchItem, RideMismatchPage, RideMismatchReport,
} from '../interfaces/ride-trip-mismatch.model';

/**
 * TAS-3734: reads the mismatch-reports relay's answers. Every field is read defensively (missing →
 * null / [] / false), so an older or newer relay never breaks the page. An answer wrapped in
 * { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));

function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

/** Known items only, lower case, without repeats. */
export function toMismatchItems(v: unknown): RideMismatchItem[] {
  const out: RideMismatchItem[] = [];
  for (const x of arr(v)) {
    const k = str(x)?.toLowerCase() as RideMismatchItem | undefined;
    if (k && RIDE_MISMATCH_ITEMS.includes(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

export function toMismatchReport(raw: unknown): RideMismatchReport | null {
  const r = obj(raw);
  const reportId = str(r?.['reportId']) ?? str(r?.['id']);
  if (!r || !reportId) return null;
  return {
    reportId,
    tripId: str(r['tripId']) ?? '',
    driverId: str(r['driverId']),
    driverName: str(r['driverName']),
    plateNumber: str(r['plateNumber']) ?? str(r['vehiclePlateNumber']),
    riderFirstName: str(r['riderFirstName']),
    items: toMismatchItems(r['items']),
    note: str(r['note']),
    tripStatusAtReport: str(r['tripStatusAtReport'])?.toLowerCase() ?? null,
    reportedAtUtc: str(r['reportedAtUtc']),
    suspendedDriver: r['suspendedDriver'] === true,
  };
}

export function toMismatchPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideMismatchPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toMismatchReport).filter((x): x is RideMismatchReport => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    totalCount,
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
  };
}

/** The captain details' `mismatchReports`; null when the relay doesn't send it (older relay). */
export function toDriverMismatchSummary(raw: unknown): RideDriverMismatchSummary | null {
  const r = obj(raw);
  if (!r) return null;
  return {
    reportsLast30Days: count(r['reportsLast30Days']),
    distinctRidersLast30Days: count(r['distinctRidersLast30Days']),
  };
}
