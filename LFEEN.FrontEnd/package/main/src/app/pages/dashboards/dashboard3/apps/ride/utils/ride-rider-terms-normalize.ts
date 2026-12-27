import {
  RideRiderTermsAcceptance, RideRiderTermsAcceptancesPage, RideRiderTermsDetail, RideRiderTermsSummary,
} from '../interfaces/ride-rider-terms.model';

/**
 * TAS-3815: reads the rider-terms relay's answers. Every field is read defensively (missing →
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
/** The first of these keys that holds a text. */
const first = (r: Record<string, any>, keys: string[]): string | null => keys.map((k) => str(r[k])).find((x) => x !== null) ?? null;

function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  if (ownKey in r) return r;
  return obj(r['data']) ?? r;
}

export function toRiderTermsSummary(raw: unknown): RideRiderTermsSummary | null {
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
export function toRiderTermsList(raw: unknown): RideRiderTermsSummary[] {
  const r = obj(raw);
  const rows = Array.isArray(raw) ? raw : arr(r?.['data'] ?? r?.['items']);
  return rows
    .map(toRiderTermsSummary)
    .filter((x): x is RideRiderTermsSummary => !!x)
    .sort((a, b) => b.version - a.version);
}

export function toRiderTermsDetail(raw: unknown): RideRiderTermsDetail | null {
  const r = unwrap(raw, 'version');
  const summary = toRiderTermsSummary(r);
  if (!r || !summary) return null;
  return {
    ...summary,
    bodyAr: text(r['bodyAr']),
    bodyEn: text(r['bodyEn']),
    createdBy: str(r['createdBy']),
    createdAtUtc: str(r['createdAtUtc']),
  };
}

/**
 * One acceptance. The backend guide isn't on hand, so the rider's id and name are read from
 * riderId / riderName first and the usual alternatives after; a row is kept even without an id.
 */
export function toRiderTermsAcceptance(raw: unknown): RideRiderTermsAcceptance | null {
  const r = obj(raw);
  if (!r) return null;
  return {
    riderId: first(r, ['riderId', 'userId', 'id']),
    riderName: first(r, ['riderName', 'userName', 'name', 'fullName']),
    acceptedAtUtc: str(r['acceptedAtUtc']),
    platform: str(r['platform'])?.toLowerCase() ?? null,
    appVersion: str(r['appVersion']),
    ipAddress: str(r['ipAddress']),
  };
}

export function toRiderTermsAcceptancesPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideRiderTermsAcceptancesPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toRiderTermsAcceptance).filter((x): x is RideRiderTermsAcceptance => !!x);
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
