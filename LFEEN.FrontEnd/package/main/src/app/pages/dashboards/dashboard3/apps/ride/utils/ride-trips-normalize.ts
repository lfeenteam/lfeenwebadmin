import {
  RideTripDetail, RideTripEvent, RideTripListItem, RideTripLocation, RideTripMoney, RideTripOffer, RideTripPassenger,
  RideTripPassengerPhone, RideTripPerson, RideTripPoint, RideTripRating, RideTripSnapshot, RideTripsLive, RideTripsPage, RideTripsQuery, RideTripVehicle,
} from '../interfaces/ride-trips.model';

/**
 * TAS-3596: reads the trips relay's answers into the page's shapes. Every field is read
 * defensively (missing → null) so an older or newer relay never breaks the page. The trip snapshot
 * follows the apps' live-state shape, whose exact field names the guide doesn't list: a few
 * likely spellings are accepted.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const first = <T>(...values: (T | null | undefined)[]): T | null => values.find((x) => x !== null && x !== undefined) ?? null;

export function toPerson(raw: unknown): RideTripPerson | null {
  const p = obj(raw);
  if (!p) return null;
  const name = str(p['name']) ?? str(p['nameAr']) ?? str(p['nameEn']) ?? '';
  const userId = str(p['userId']);
  const driverId = str(p['driverId']);
  if (!name && !userId && !driverId) return null;
  return { userId, driverId, name };
}

/** Halalas from a halalas field, else from a riyals field (×100). */
function halalas(h: unknown, riyals: unknown): number | null {
  const direct = num(h);
  if (direct !== null) return Math.round(direct);
  const r = num(riyals);
  return r === null ? null : Math.round(r * 100);
}

export function toListItem(raw: unknown): RideTripListItem | null {
  const t = obj(raw);
  const tripId = str(t?.['tripId']) ?? str(t?.['id']);
  if (!t || !tripId) return null;
  const statusKey = str(t['statusKey']) ?? '';
  return {
    tripId,
    statusKey,
    statusText: str(t['statusText']),
    isLive: typeof t['isLive'] === 'boolean' ? t['isLive'] : false,
    createdAtUtc: str(t['createdAtUtc']),
    statusChangedAtUtc: str(t['statusChangedAtUtc']),
    rider: toPerson(t['rider']),
    driver: toPerson(t['driver']),
    plateNumber: str(t['plateNumber']),
    categoryKey: str(t['categoryKey']),
    fareHalalas: halalas(t['fareHalalas'], t['fare']),
    paymentMethod: str(t['paymentMethod']),
    pickupAddress: str(t['pickupAddress']),
    dropoffAddress: str(t['dropoffAddress']),
    endedBy: str(t['endedBy']),
    endReason: str(t['endReason']),
  };
}

export function toLive(raw: unknown): RideTripsLive | null {
  const l = obj(raw);
  if (!l) return null;
  const n = (k: string) => Math.max(0, Math.round(num(l[k]) ?? 0));
  return {
    total: n('total'),
    requested: n('requested'),
    searching: n('searching'),
    assigned: n('assigned'),
    arriving: n('arriving'),
    arrived: n('arrived'),
    inProgress: n('inProgress'),
  };
}

export function toTripsPage(raw: unknown, q: Pick<RideTripsQuery, 'pageNumber' | 'pageSize'>): RideTripsPage {
  const r = obj(raw) ?? {};
  const items = arr(r['items']).map(toListItem).filter((x): x is RideTripListItem => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalCount,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
    live: toLive(r['live']),
  };
}

function toVehicle(raw: unknown): RideTripVehicle | null {
  const v = obj(raw);
  if (!v) return null;
  const vehicle: RideTripVehicle = {
    make: str(v['make']) ?? str(v['brand']),
    model: str(v['model']),
    color: str(v['color']),
    year: num(v['year']),
    plateNumber: str(v['plateNumber']) ?? str(v['plate']),
  };
  return Object.values(vehicle).some((x) => x !== null) ? vehicle : null;
}

function toLocation(raw: unknown): RideTripLocation | null {
  const l = obj(raw);
  const latitude = num(l?.['latitude']) ?? num(l?.['lat']);
  const longitude = num(l?.['longitude']) ?? num(l?.['lng']);
  if (!l || latitude === null || longitude === null) return null;
  return {
    latitude,
    longitude,
    atUtc: str(l['atUtc']) ?? str(l['updatedAtUtc']) ?? str(l['recordedAtUtc']),
    heading: num(l['heading']) ?? num(l['bearing']) ?? num(l['course']),
  };
}

const address = (v: unknown): string | null => str(v) ?? str(obj(v)?.['address']) ?? str(obj(v)?.['label']) ?? str(obj(v)?.['name']);

/** A pickup / drop-off point ({ latitude, longitude, address }); null without coordinates. */
function toPoint(raw: unknown): RideTripPoint | null {
  const p = obj(raw);
  const latitude = num(p?.['latitude']) ?? num(p?.['lat']);
  const longitude = num(p?.['longitude']) ?? num(p?.['lng']);
  if (!p || latitude === null || longitude === null) return null;
  return { latitude, longitude, address: address(p) };
}

function toMoney(raw: unknown): RideTripMoney | null {
  const m = obj(raw);
  if (!m) return null;
  const h = (k: string) => {
    const v = num(m[k]);
    return v === null ? null : Math.round(v);
  };
  return {
    fareHalalas: h('fareHalalas'),
    fareExcludingVatHalalas: h('fareExcludingVatHalalas'),
    vatHalalas: h('vatHalalas'),
    commissionHalalas: h('commissionHalalas'),
    driverNetHalalas: h('driverNetHalalas'),
    commissionRuleId: typeof m['commissionRuleId'] === 'string' && m['commissionRuleId'] ? m['commissionRuleId'] : null,
    commissionRuleScopeKey: typeof m['commissionRuleScopeKey'] === 'string' && m['commissionRuleScopeKey'] ? m['commissionRuleScopeKey'] : null,
    commissionRuleVersion: h('commissionRuleVersion'),
    charged: m['charged'] === true,
  };
}

export function toSnapshot(raw: unknown, tripId: string): RideTripSnapshot {
  const t = obj(raw) ?? {};
  const category = obj(t['category']) ?? obj(t['vehicleCategory']);
  const fare = obj(t['fare']) ?? obj(t['price']) ?? obj(t['quote']);
  const driver = obj(t['driver']);
  return {
    tripId: str(t['tripId']) ?? str(t['id']) ?? tripId,
    statusKey: str(t['statusKey']) ?? str(t['status']) ?? '',
    statusText: str(t['statusText']),
    createdAtUtc: str(t['createdAtUtc']) ?? str(t['requestedAtUtc']),
    statusChangedAtUtc: str(t['statusChangedAtUtc']),
    pickupAddress: str(t['pickupAddress']) ?? address(t['pickup']),
    dropoffAddress: str(t['dropoffAddress']) ?? address(t['dropoff']) ?? address(t['destination']),
    pickup: toPoint(t['pickup']),
    dropoff: toPoint(t['dropoff']) ?? toPoint(t['destination']),
    categoryKey: str(t['categoryKey']) ?? str(category?.['key']),
    categoryName: str(category?.['nameAr']) ?? str(category?.['name']),
    fareHalalas: first(halalas(t['fareHalalas'], typeof t['fare'] === 'number' ? t['fare'] : null), halalas(fare?.['fareHalalas'] ?? fare?.['halalas'] ?? fare?.['amountHalalas'], fare?.['amount'])),
    paymentMethod: str(t['paymentMethod']),
    vehicle: toVehicle(t['vehicle']) ?? toVehicle(driver?.['vehicle']),
    driverLocation: toLocation(t['driverLocation']),
    etaSeconds: num(t['etaSeconds']),
  };
}

function toEvent(raw: unknown): RideTripEvent | null {
  const e = obj(raw);
  const to = str(e?.['to']);
  if (!e || !to) return null;
  // BUG-5252: the relay's own words for the reason, only when it sends them.
  const reasonText = str(e['reasonText']);
  return {
    from: str(e['from']), to, actor: str(e['actor']), occurredAtUtc: str(e['occurredAtUtc']), reason: str(e['reason']),
    ...(reasonText ? { reasonText } : {}),
  };
}

function toOffer(raw: unknown, i: number): RideTripOffer | null {
  const o = obj(raw);
  if (!o) return null;
  return {
    offerId: str(o['offerId']) ?? `offer-${i}`,
    driver: toPerson(o['driver']),
    waveNumber: num(o['waveNumber']),
    sentAtUtc: str(o['sentAtUtc']),
    expiresAtUtc: str(o['expiresAtUtc']),
    closedAtUtc: str(o['closedAtUtc']),
    status: str(o['status']) ?? 'pending',
    toPickupMeters: num(o['toPickupMeters']),
    toPickupSeconds: num(o['toPickupSeconds']),
  };
}

function toRating(raw: unknown): RideTripRating | null {
  const r = obj(raw);
  if (!r) return null;
  const stars = num(r['stars']);
  if (stars === null && !str(r['skippedAtUtc'])) return null;
  return {
    stars: Math.max(0, Math.min(5, Math.round(stars ?? 0))),
    tags: arr(r['tags']).map(str).filter((x): x is string => !!x),
    comment: str(r['comment']),
    ratedAtUtc: str(r['ratedAtUtc']),
    skippedAtUtc: str(r['skippedAtUtc']),
    exclusionKey: str(r['exclusionKey'])?.toLowerCase() ?? null,
    excludedAtUtc: str(r['excludedAtUtc']),
  };
}

/** Oldest first, as the guide promises (sorted again in case). */
function byTime<T>(list: T[], at: (x: T) => string | null): T[] {
  return list
    .map((x, i) => ({ x, i, t: Date.parse(at(x) ?? '') }))
    .sort((a, b) => (Number.isNaN(a.t) || Number.isNaN(b.t) ? a.i - b.i : a.t - b.t || a.i - b.i))
    .map((w) => w.x);
}

/** TAS-4127: the other person in the car; null when there is no name and no number to show. */
export function toPassenger(raw: unknown): RideTripPassenger | null {
  const p = obj(raw);
  if (!p) return null;
  const name = str(p['name']);
  const phoneMasked = str(p['phoneMasked']);
  if (!name && !phoneMasked) return null;
  const left = num(p['messagesLeft']);
  return {
    name: name ?? '',
    phoneMasked,
    messageStatusKey: str(p['messageStatusKey'])?.toLowerCase() ?? null,
    messagesLeft: left === null ? null : Math.max(0, Math.round(left)),
  };
}

/**
 * TAS-4127: the passenger of a trip booked for someone else. The Ride guide puts the fields inside
 * `trip`, the relay's note beside it: both are read. isForAnotherPerson = false wins (no passenger).
 */
function tripPassenger(r: Record<string, any>): RideTripPassenger | null {
  const snapshot = obj(r['trip']);
  const flag = r['isForAnotherPerson'] ?? snapshot?.['isForAnotherPerson'];
  if (flag === false) return null;
  return toPassenger(r['passenger']) ?? toPassenger(snapshot?.['passenger']);
}

/** TAS-4127: passenger-phone's answer (flat, or in a `data` envelope); null when it carries no number. */
export function toPassengerPhone(raw: unknown): RideTripPassengerPhone | null {
  const top = obj(raw);
  const p = str(top?.['phone']) ? top : obj(top?.['data']);
  const phone = str(p?.['phone']);
  return phone ? { name: str(p?.['name']) ?? '', phone } : null;
}

export function toTripDetail(raw: unknown, tripId: string): RideTripDetail {
  const r = obj(raw) ?? {};
  const trip = toSnapshot(r['trip'], tripId);
  const events = byTime(arr(r['events']).map(toEvent).filter((x): x is RideTripEvent => !!x), (e) => e.occurredAtUtc);
  const lastEvent = events[events.length - 1];
  // BUG-5252: the relay's own words for the end reason, only when it sends them.
  const endReasonText = str(r['endReasonText']);
  // TAS-4127: only on a trip booked for someone else, so every other trip reads exactly as before.
  const passenger = tripPassenger(r);
  return {
    ...(endReasonText ? { endReasonText } : {}),
    ...(passenger ? { passenger } : {}),
    trip,
    rider: toPerson(r['rider']),
    driver: toPerson(r['driver']),
    endReason: str(r['endReason']),
    endedBy: str(r['endedBy']) ?? str(obj(r['trip'])?.['endedBy']) ?? (lastEvent && lastEvent.to === trip.statusKey ? lastEvent.actor : null),
    canEndForEmergency: r['canEndForEmergency'] === true,
    events,
    offers: byTime(arr(r['offers']).map(toOffer).filter((x): x is RideTripOffer => !!x), (o) => o.sentAtUtc),
    // The rating may come beside the trip or inside its snapshot.
    rating: toRating(r['rating']) ?? toRating(obj(r['trip'])?.['rating']),
    money: toMoney(r['money']),
  };
}

// ── Riyadh days (UTC+3 all year, no daylight saving) ──────────────────────────

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Today in Riyadh as yyyy-MM-dd. */
export function riyadhToday(now: Date = new Date()): string {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

/** A real calendar day in yyyy-MM-dd. */
export function isDay(value: string | null | undefined): value is string {
  if (!value || !DAY_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** The day `n` days after (or before, n < 0) a yyyy-MM-dd day. */
export function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both included (1 for the same day). */
export function daysInRange(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}
