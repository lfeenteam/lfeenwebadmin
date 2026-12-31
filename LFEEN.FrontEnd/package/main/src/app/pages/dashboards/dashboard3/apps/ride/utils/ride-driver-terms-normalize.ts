import {
  RideDriverTermsAcceptance, RideDriverTermsAcceptancesPage, RideDriverTermsDetail, RideDriverTermsPending, RideDriverTermsPendingPage,
  RideDriverTermsSummary,
} from '../interfaces/ride-driver-terms.model';

/**
 * TAS-3736: reads the driver-terms relay's answers. Every field is read defensively (missing →
 * '' / null / 0 / false), so an older or newer relay never breaks the page. An answer wrapped in
 * { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
/** A text kept as written (a body's own line breaks and spaces stay). */
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = r['data'];
  if (ownKey in r) return r;
  return obj(data) ?? r;
}

export function toDriverTermsSummary(raw: unknown): RideDriverTermsSummary | null {
  const r = obj(raw);
  const version = num(r?.['version']);
  if (!r || version === null || version < 1) return null;
  return {
    version: Math.round(version),
    titleAr: str(r['titleAr']) ?? '',
    titleEn: str(r['titleEn']) ?? '',
    isPublished: r['isPublished'] === true,
    publishedAtUtc: str(r['publishedAtUtc']),
    acceptedCount: count(r['acceptedCount']),
  };
}

/** The versions, newest first (the API's order, made sure of here). */
export function toDriverTermsList(raw: unknown): RideDriverTermsSummary[] {
  const r = obj(raw);
  const rows = Array.isArray(raw) ? raw : arr(r?.['data'] ?? r?.['items']);
  return rows
    .map(toDriverTermsSummary)
    .filter((x): x is RideDriverTermsSummary => !!x)
    .sort((a, b) => b.version - a.version);
}

export function toDriverTermsDetail(raw: unknown): RideDriverTermsDetail | null {
  const r = unwrap(raw, 'version');
  const summary = toDriverTermsSummary(r);
  if (!r || !summary) return null;
  return {
    ...summary,
    bodyAr: text(r['bodyAr']),
    bodyEn: text(r['bodyEn']),
    createdBy: str(r['createdBy']),
    createdAtUtc: str(r['createdAtUtc']),
  };
}

export function toDriverTermsAcceptance(raw: unknown): RideDriverTermsAcceptance | null {
  const r = obj(raw);
  const driverId = str(r?.['driverId']);
  if (!r || !driverId) return null;
  return {
    driverId,
    driverName: str(r['driverName']),
    acceptedAtUtc: str(r['acceptedAtUtc']),
    platform: str(r['platform'])?.toLowerCase() ?? null,
    appVersion: str(r['appVersion']),
    ipAddress: str(r['ipAddress']),
  };
}

export function toDriverTermsAcceptancesPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideDriverTermsAcceptancesPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toDriverTermsAcceptance).filter((x): x is RideDriverTermsAcceptance => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    totalCount,
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
    approvedDriversCount: count(r['approvedDriversCount']),
    notAcceptedCount: count(r['notAcceptedCount']),
  };
}

/** TAS-4145: one captain who hasn't accepted; a row without a driverId is dropped. */
export function toDriverTermsPending(raw: unknown): RideDriverTermsPending | null {
  const r = obj(raw);
  const driverId = str(r?.['driverId']);
  if (!r || !driverId) return null;
  return {
    driverId,
    userId: str(r['userId']),
    driverName: str(r['driverName']),
    phone: str(r['phone']) ?? str(r['mobile']),
  };
}

export function toDriverTermsPendingPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideDriverTermsPendingPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toDriverTermsPending).filter((x): x is RideDriverTermsPending => !!x);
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
