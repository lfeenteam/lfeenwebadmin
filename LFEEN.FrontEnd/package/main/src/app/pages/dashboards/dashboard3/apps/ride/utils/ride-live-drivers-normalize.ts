import {
  RIDE_LIVE_RULES, RideLiveAvailability, RideLiveDriver, RideLiveMapAnswer, RideLiveMapPoint, RideLivePage, RideLiveQuery,
  RideLiveSummary, RideLiveZoneCount, RideLiveZonesPage, RideLiveZonesQuery,
} from '../interfaces/ride-live-drivers.model';

/**
 * TAS-3542: reads the live captains relay into the page's shapes. Every field is read defensively
 * (missing → null / 0), so an older or newer relay never breaks the page. An answer wrapped in
 * { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The payload itself, or its `data` when the relay wraps it. */
function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

/** A latitude / longitude pair, or nulls when either is missing or out of range. */
function point(lat: unknown, lng: unknown): { latitude: number | null; longitude: number | null } {
  const a = num(lat);
  const b = num(lng);
  if (a === null || b === null || Math.abs(a) > 90 || Math.abs(b) > 180) return { latitude: null, longitude: null };
  return { latitude: a, longitude: b };
}

export function toAvailability(v: unknown): RideLiveAvailability {
  return (str(v) ?? '').toLowerCase() === 'busy' ? 'busy' : 'online';
}

export function toLiveDriver(raw: unknown, staleAfterSeconds: number): RideLiveDriver | null {
  const d = obj(raw);
  const driverId = str(d?.['driverId']) ?? str(d?.['id']);
  if (!d || !driverId) return null;
  const at = point(d['latitude'], d['longitude']);
  const heard = num(d['heardSecondsAgo']);
  // The relay decides; without its flag: no location heard, or heard too long ago.
  const stale = typeof d['isStale'] === 'boolean' ? d['isStale'] : heard === null || heard > staleAfterSeconds;
  return {
    driverId,
    userId: str(d['userId']),
    nameAr: str(d['nameAr']),
    nameEn: str(d['nameEn']),
    availability: toAvailability(d['availability']),
    availabilityChangedAtUtc: str(d['availabilityChangedAtUtc']),
    latitude: at.latitude,
    longitude: at.longitude,
    headingDegrees: num(d['headingDegrees']),
    speedKmh: num(d['speedKmh']),
    accuracyMeters: num(d['accuracyMeters']),
    locationRecordedAtUtc: str(d['locationRecordedAtUtc']),
    heardAtUtc: str(d['heardAtUtc']),
    heardSecondsAgo: heard === null ? null : Math.max(0, Math.round(heard)),
    isStale: stale,
    zoneCode: str(d['zoneCode']),
    zoneNameAr: str(d['zoneNameAr']),
    zoneNameEn: str(d['zoneNameEn']),
    plateNumber: str(d['plateNumber']),
    vehicleMake: str(d['vehicleMake']),
    vehicleModel: str(d['vehicleModel']),
    vehicleColor: str(d['vehicleColor']),
    categoryKey: str(d['categoryKey']),
    categoryNameAr: str(d['categoryNameAr']),
    categoryNameEn: str(d['categoryNameEn']),
    currentTripId: str(d['currentTripId']),
  };
}

function toZoneCount(raw: unknown): RideLiveZoneCount | null {
  const z = obj(raw);
  const code = str(z?.['code']);
  if (!z || !code) return null;
  return { code, nameAr: str(z['nameAr']), nameEn: str(z['nameEn']), online: count(z['online']), busy: count(z['busy']) };
}

export function toLiveSummary(raw: unknown): RideLiveSummary {
  const s = obj(raw);
  const online = count(s?.['online']);
  const busy = count(s?.['busy']);
  return {
    total: num(s?.['total']) !== null ? count(s?.['total']) : online + busy,
    online,
    busy,
    stale: count(s?.['stale']),
    noLocation: count(s?.['noLocation']),
    outsideZones: count(s?.['outsideZones']),
    zones: arr(s?.['zones']).map(toZoneCount).filter((z): z is RideLiveZoneCount => !!z),
  };
}

export function toLivePage(raw: unknown, q: Pick<RideLiveQuery, 'pageNumber' | 'pageSize'>): RideLivePage {
  const p = unwrap(raw, 'summary');
  const staleAfter = num(p?.['staleAfterSeconds']) ?? RIDE_LIVE_RULES.staleAfterSeconds;
  const items = arr(p?.['items']).map((i) => toLiveDriver(i, staleAfter)).filter((d): d is RideLiveDriver => !!d);
  const pageSize = Math.max(1, Math.round(num(p?.['pageSize']) ?? q.pageSize));
  const totalCount = num(p?.['totalCount']) !== null ? count(p?.['totalCount']) : items.length;
  return {
    summary: toLiveSummary(p?.['summary']),
    items,
    pageNumber: Math.max(1, Math.round(num(p?.['pageNumber']) ?? q.pageNumber)),
    pageSize,
    totalCount,
    totalPages: Math.max(1, Math.round(num(p?.['totalPages']) ?? Math.ceil(totalCount / pageSize))),
    isCapped: p?.['isCapped'] === true,
    // Only an explicit false means the store is down.
    locationsAvailable: p?.['locationsAvailable'] !== false,
    staleAfterSeconds: staleAfter,
    generatedAtUtc: str(p?.['generatedAtUtc']),
  };
}

// ── TAS-3861 ────────────────────────────────────────────────────────────────

/** drivers/live/zones: a page of zone counts. */
export function toLiveZonesPage(raw: unknown, q: Pick<RideLiveZonesQuery, 'pageNumber' | 'pageSize'>): RideLiveZonesPage {
  const p = unwrap(raw, 'items');
  const items = arr(p?.['items']).map(toZoneCount).filter((z): z is RideLiveZoneCount => !!z);
  const pageSize = Math.max(1, Math.round(num(p?.['pageSize']) ?? q.pageSize));
  const totalCount = num(p?.['totalCount']) !== null ? count(p?.['totalCount']) : items.length;
  return {
    items,
    pageNumber: Math.max(1, Math.round(num(p?.['pageNumber']) ?? q.pageNumber)),
    pageSize,
    totalCount,
    totalPages: Math.max(1, Math.round(num(p?.['totalPages']) ?? Math.ceil(totalCount / pageSize))),
  };
}

/** One map point; null without an id or a valid location (the map can't draw it). */
export function toLiveMapPoint(raw: unknown): RideLiveMapPoint | null {
  const d = obj(raw);
  const driverId = str(d?.['driverId']) ?? str(d?.['id']);
  if (!d || !driverId) return null;
  const at = point(d['latitude'], d['longitude']);
  if (at.latitude === null || at.longitude === null) return null;
  return {
    driverId,
    nameAr: str(d['nameAr']),
    nameEn: str(d['nameEn']),
    availability: toAvailability(d['availability']),
    isStale: d['isStale'] === true,
    latitude: at.latitude,
    longitude: at.longitude,
    headingDegrees: num(d['headingDegrees']),
  };
}

/** drivers/live/map: the points to draw. */
export function toLiveMapAnswer(raw: unknown): RideLiveMapAnswer {
  const p = unwrap(raw, 'points');
  return {
    points: arr(p?.['points']).map(toLiveMapPoint).filter((x): x is RideLiveMapPoint => !!x),
    isTruncated: p?.['isTruncated'] === true,
    generatedAtUtc: str(p?.['generatedAtUtc']),
  };
}

/**
 * The map's points from a drivers/live page. Used only when drivers/live/map is missing (an admin
 * API from before TAS-3861): the map then draws the up-to-200 captains of one page, as before.
 */
export function mapAnswerFromLivePage(page: RideLivePage): RideLiveMapAnswer {
  const points = page.items
    .filter((d) => d.latitude !== null && d.longitude !== null)
    .map((d) => ({
      driverId: d.driverId, nameAr: d.nameAr, nameEn: d.nameEn, availability: d.availability, isStale: d.isStale,
      latitude: d.latitude!, longitude: d.longitude!, headingDegrees: d.headingDegrees,
    }));
  return { points, isTruncated: page.totalCount > page.items.length, generatedAtUtc: page.generatedAtUtc };
}

/**
 * A zones page made here from a full list, with the relay's rules: search by name or code, busiest
 * first (online + busy), then by code. Used by the local data, and when drivers/live/zones is missing
 * (the list then comes from drivers/live's summary.zones).
 */
export function pageZones(zones: RideLiveZoneCount[], q: RideLiveZonesQuery): RideLiveZonesPage {
  const term = q.search.trim().toLowerCase();
  const matched = zones
    .filter((z) => !term || [z.code, z.nameAr, z.nameEn].some((v) => (v ?? '').toLowerCase().includes(term)))
    .sort((a, b) => b.online + b.busy - (a.online + a.busy) || a.code.localeCompare(b.code));
  const pageSize = Math.max(1, q.pageSize);
  const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
  const pageNumber = Math.min(Math.max(1, q.pageNumber), totalPages);
  const start = (pageNumber - 1) * pageSize;
  return { items: matched.slice(start, start + pageSize), pageNumber, pageSize, totalCount: matched.length, totalPages };
}

/** The captain's name in the page's language, the other one when missing. */
export function liveDriverName(d: Pick<RideLiveDriver, 'nameAr' | 'nameEn'>, lang: string): string | null {
  return lang === 'en' ? d.nameEn ?? d.nameAr : d.nameAr ?? d.nameEn;
}

/** A zone's or a category's name in the page's language. */
export function liveName(ar: string | null, en: string | null, lang: string): string | null {
  return lang === 'en' ? en ?? ar : ar ?? en;
}
