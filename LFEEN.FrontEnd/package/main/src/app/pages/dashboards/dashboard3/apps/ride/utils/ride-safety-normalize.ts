import {
  RIDE_SAFETY_OUTCOMES, RideSafetyCounts, RideSafetyDetail, RideSafetyEvent, RideSafetyIncident, RideSafetyPage, RideSafetyStatus,
  RideTripAccident, RideTripAccidentPhoto, RideTripAccidentsPage,
} from '../interfaces/ride-safety.model';
import { toTripDetail } from './ride-trips-normalize';

/**
 * TAS-3659: reads the safety relay's answers into the page's shapes. Every field is read
 * defensively (missing → null / 0), so an older or newer relay never breaks the page. An answer
 * wrapped in { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The payload itself, or its `data` when the relay wraps it. */
function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

const STATUSES: readonly RideSafetyStatus[] = ['open', 'acknowledged', 'resolved'];

export function toSafetyStatus(v: unknown): RideSafetyStatus {
  const key = (str(v) ?? '').toLowerCase() as RideSafetyStatus;
  return STATUSES.includes(key) ? key : 'open';
}

export function toIncident(raw: unknown): RideSafetyIncident | null {
  const i = obj(raw);
  const incidentId = str(i?.['incidentId']) ?? str(i?.['id']);
  if (!i || !incidentId) return null;
  return {
    incidentId,
    tripId: str(i['tripId']) ?? '',
    statusKey: toSafetyStatus(i['statusKey'] ?? i['status']),
    reporterRole: (str(i['reporterRole']) ?? '').toLowerCase(),
    reporterName: str(i['reporterName']) ?? '',
    tripStatusAtReport: str(i['tripStatusAtReport']),
    reportedAtUtc: str(i['reportedAtUtc']),
    lastPressedAtUtc: str(i['lastPressedAtUtc']),
    // TAS-4113: 0 = the phone sent the report by itself (no press). Missing still reads as one press.
    pressCount: Math.max(0, Math.round(num(i['pressCount']) ?? 1)),
    latitude: num(i['latitude']),
    longitude: num(i['longitude']),
    accuracyMeters: num(i['accuracyMeters']),
    locationRecordedAtUtc: str(i['locationRecordedAtUtc']),
    locationSource: str(i['locationSource']),
    acknowledgedAtUtc: str(i['acknowledgedAtUtc']),
    acknowledgedBy: str(i['acknowledgedBy']),
    resolvedAtUtc: str(i['resolvedAtUtc']),
    resolvedBy: str(i['resolvedBy']),
    outcome: str(i['outcome']),
    alertsSent: Math.max(0, Math.round(num(i['alertsSent']) ?? 0)),
    nextAlertAtUtc: str(i['nextAlertAtUtc']),
    lastAlertError: str(i['lastAlertError']),
    isAutomatic: i['isAutomatic'] === true,
    crashDetectedAtUtc: str(i['crashDetectedAtUtc']),
    reporterSaidSafeAtUtc: str(i['reporterSaidSafeAtUtc']),
  };
}

function toAccidentPhoto(raw: unknown): RideTripAccidentPhoto | null {
  const p = obj(raw);
  const photoId = str(p?.['photoId']) ?? str(p?.['id']);
  return p && photoId ? { photoId, addedAtUtc: str(p['addedAtUtc']) } : null;
}

/** TAS-4113: one accident record (trip-accidents, or accidents[] in a report's details). */
export function toAccident(raw: unknown): RideTripAccident | null {
  const a = obj(raw);
  const accidentId = str(a?.['accidentId']) ?? str(a?.['id']);
  if (!a || !accidentId) return null;
  return {
    accidentId,
    tripId: str(a['tripId']) ?? '',
    driverUserId: str(a['driverUserId']),
    driverName: str(a['driverName']),
    tripStatusAtReport: str(a['tripStatusAtReport']),
    occurredAtUtc: str(a['occurredAtUtc']),
    reportedAtUtc: str(a['reportedAtUtc']),
    detected: a['detected'] === true,
    latitude: num(a['latitude']),
    longitude: num(a['longitude']),
    note: str(a['note']),
    sosIncidentId: str(a['sosIncidentId']),
    photos: arr(a['photos']).map(toAccidentPhoto).filter((x): x is RideTripAccidentPhoto => !!x),
  };
}

export function toAccidents(raw: unknown): RideTripAccident[] {
  return arr(raw).map(toAccident).filter((x): x is RideTripAccident => !!x);
}

/** TAS-4113: the trip-accidents list, wrapped in { data } or not. */
export function toAccidentsPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideTripAccidentsPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = toAccidents(r['items']);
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

export function toCounts(raw: unknown): RideSafetyCounts {
  const c = obj(raw);
  return {
    open: Math.max(0, Math.round(num(c?.['open']) ?? 0)),
    acknowledged: Math.max(0, Math.round(num(c?.['acknowledged']) ?? 0)),
    oldestOpenReportedAtUtc: str(c?.['oldestOpenReportedAtUtc']),
  };
}

export function toSafetyPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideSafetyPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toIncident).filter((x): x is RideSafetyIncident => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    counts: toCounts(r['counts']),
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalCount,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
  };
}

function toEvent(raw: unknown): RideSafetyEvent | null {
  const e = obj(raw);
  const kind = str(e?.['kind']) ?? str(e?.['type']);
  if (!e || !kind) return null;
  return {
    kind: kind.toLowerCase(),
    actor: str(e['actor'])?.toLowerCase() ?? null,
    note: str(e['note']),
    occurredAtUtc: str(e['occurredAtUtc']),
  };
}

/** Oldest first, as the guide promises (sorted again in case; unknown times keep their place). */
function byTime(list: RideSafetyEvent[]): RideSafetyEvent[] {
  return list
    .map((x, i) => ({ x, i, t: Date.parse(x.occurredAtUtc ?? '') }))
    .sort((a, b) => (Number.isNaN(a.t) || Number.isNaN(b.t) ? a.i - b.i : a.t - b.t || a.i - b.i))
    .map((w) => w.x);
}

export function toSafetyDetail(raw: unknown, incidentId: string): RideSafetyDetail {
  const r = unwrap(raw, 'incident') ?? {};
  const incident = toIncident(r['incident']) ?? toIncident({ ...obj(r['incident']), incidentId }) ?? emptyIncident(incidentId);
  const tripRaw = obj(r['trip']);
  const outcomes = arr(r['outcomes']).map(str).filter((x): x is string => !!x);
  return {
    incident,
    resolutionNote: str(r['resolutionNote']),
    canAcknowledge: r['canAcknowledge'] === true,
    canResolve: r['canResolve'] === true,
    events: byTime(arr(r['events']).map(toEvent).filter((x): x is RideSafetyEvent => !!x)),
    outcomes: outcomes.length ? outcomes : [...RIDE_SAFETY_OUTCOMES],
    trip: tripRaw ? toTripDetail(tripRaw, incident.tripId) : null,
    accidents: toAccidents(r['accidents']),
  };
}

function emptyIncident(incidentId: string): RideSafetyIncident {
  return toIncident({ incidentId }) as RideSafetyIncident;
}

/** The short reference shown on screen: the id's first 8 characters, like the trips' #ABCD1234. */
export function shortRef(id: string | null | undefined): string {
  return (id ?? '').replace(/-/g, '').slice(0, 8).toUpperCase();
}
