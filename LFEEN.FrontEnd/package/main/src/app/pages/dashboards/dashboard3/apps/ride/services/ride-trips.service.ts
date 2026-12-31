import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toOptions } from '../utils/ride-pricing-normalize';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_TRIP_EMERGENCY_STATUSES, RIDE_TRIP_LIVE_STATUSES, RIDE_TRIP_STATUSES, RIDE_TRIPS_RULES,
  RideTripDetail, RideTripEvent, RideTripListItem, RideTripOffer, RideTripPassengerPhone, RideTripPerson, RideTripsPage,
  RideTripsQuery,
} from '../interfaces/ride-trips.model';
import { daysInRange, isDay, toPassengerPhone, toTripDetail, toTripsPage } from '../utils/ride-trips-normalize';

/**
 * TAS-3596: true = the trips pages work on local sample data with no request to the admin API (a
 * demo, or while the relay is down). The relay api/admin/ride/trips is built, so this stays false.
 * The local source follows the same rules and error codes as Ride.
 */
export const RIDE_TRIPS_LOCAL_DATA = false;

/** What the trips pages need, from the relay or from local data. */
export abstract class RideTripsApi {
  abstract list(query: RideTripsQuery): Observable<RideTripsPage>;
  abstract get(tripId: string): Observable<RideTripDetail>;
  /** Ends a trip from assigned … in_progress; answers the trip's details after it closes. */
  abstract emergencyEnd(tripId: string, reason: string): Observable<RideTripDetail>;
  /**
   * TAS-4127: the full number of the person in the car (a trip booked for someone else). Asked only
   * when the admin presses "Show number" (RideTrips.Manage); every read is written to the audit log
   * by the admin API, so it is sent once (no retry) and the answer is never cached.
   * 404 RIDE_PASSENGER_PHONE_NOT_KEPT = no other passenger, or the number was erased.
   */
  abstract passengerPhone(tripId: string): Observable<RideTripPassengerPhone>;
  /**
   * The platform's vehicle categories (key → Arabic / English name), so a trip's category shows by
   * its real name, a newly added one too. Best effort: without access to the list it is empty and
   * the key shows instead.
   */
  abstract categories(): Observable<RidePricingOption[]>;
}

/** The admin API relay. The emergency end is sent once (no retry); ids are URL-encoded. */
@Injectable()
export class RideTripsHttpService extends RideTripsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/trips`;

  list(q: RideTripsQuery): Observable<RideTripsPage> {
    let params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    if (q.from) params = params.set('from', q.from);
    if (q.to) params = params.set('to', q.to);
    if (q.search.trim()) params = params.set('search', q.search.trim());
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toTripsPage(raw, q)));
  }

  get(tripId: string): Observable<RideTripDetail> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(tripId)}`).pipe(map((raw) => toTripDetail(raw, tripId)));
  }

  emergencyEnd(tripId: string, reason: string): Observable<RideTripDetail> {
    return this.http
      .post<unknown>(`${this.base}/${encodeURIComponent(tripId)}/emergency-end`, { reason })
      .pipe(map((raw) => toTripDetail(raw, tripId)));
  }

  passengerPhone(tripId: string): Observable<RideTripPassengerPhone> {
    return this.http.get<unknown>(`${this.base}/${encodeURIComponent(tripId)}/passenger-phone`).pipe(
      map((raw) => {
        const phone = toPassengerPhone(raw);
        // An answer without a number reads like "not kept" (nothing to show).
        if (!phone) throw fail(404, 'RIDE_PASSENGER_PHONE_NOT_KEPT', '');
        return phone;
      })
    );
  }

  categories(): Observable<RidePricingOption[]> {
    return this.http
      .get<unknown>(`${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`)
      .pipe(map((raw) => toOptions(raw, 'key')), catchError(() => of([])));
  }
}

/**
 * The list's last filters (its URL query), so "Back to trips" on a trip returns to the same tab,
 * range, search and page. Root-level and in memory only; empty after a reload.
 */
@Injectable({ providedIn: 'root' })
export class RideTripsListMemory {
  readonly params = signal<Params>({});
  /** The vehicle categories' names, read once per session (null = not asked yet). */
  readonly categories = signal<RidePricingOption[] | null>(null);
}

/** A category key in words: its name from the categories list in the page's language, else the key. */
export function rideCategoryName(list: RidePricingOption[] | null, key: string | null, lang: string | undefined): string {
  if (!key) return '—';
  const o = (list ?? []).find((c) => c.code === key);
  return (lang === 'en' ? o?.nameEn || o?.nameAr : o?.nameAr || o?.nameEn) || key;
}

// ── Local data ────────────────────────────────────────────────────────────────

const LOCAL_DELAY_MS = 300;
const MINUTE = 60_000;

interface LocalTrip extends RideTripListItem {
  detail: RideTripDetail;
}

const RIDERS = ['سارة العتيبي', 'عبدالله الشهري', 'نورة القحطاني', 'ماجد العنزي', 'ريم الدوسري', 'فيصل السبيعي', 'هند الزهراني', 'تركي الغامدي', 'لمى الحربي', 'يوسف المالكي'];
const DRIVERS: [string, string, string, string][] = [
  ['خالد الحربي', 'ABC 1234', 'تويوتا', 'كامري'],
  ['فهد الدوسري', 'RSL 7781', 'هيونداي', 'أكسنت'],
  ['عمر المطيري', 'DHW 4410', 'كيا', 'سبورتاج'],
  ['وليد الشمري', 'KLM 8814', 'نيسان', 'صني'],
  ['سلطان العمري', 'QRS 5521', 'تويوتا', 'يارس'],
  ['بدر الحربي', 'HTY 6602', 'هيونداي', 'إلنترا'],
];
const PLACES = ['برج العليا', 'مطار الملك خالد الدولي', 'حي الياسمين', 'النخيل مول', 'حي الملقا', 'حي الصحافة', 'الدرعية', 'بوليفارد الرياض', 'حي الورود', 'جامعة الملك سعود', 'حي النرجس', 'السليمانية'];
const CATEGORIES = ['economy', 'comfort', 'economy', 'family_xl', 'economy'];

/** The statuses the sample walks through, newest trip first: six live, then ended ones. */
const SAMPLE_STATUSES = [
  'arriving', 'searching', 'in_progress', 'assigned', 'arrived', 'in_progress',
  'completed', 'no_captain', 'completed', 'emergency_ended', 'cancelled', 'completed',
  'expired', 'completed', 'no_show', 'completed', 'cancelled', 'completed',
  'completed', 'no_captain', 'completed', 'completed', 'cancelled', 'completed',
];

/** The status path a trip took to reach `status`, and who moved it each time. */
function pathTo(status: string): [string, string][] {
  const start: [string, string][] = [['requested', 'rider'], ['searching', 'system']];
  const assigned: [string, string][] = [...start, ['assigned', 'driver'], ['arriving', 'driver']];
  const onTrip: [string, string][] = [...assigned, ['arrived', 'driver'], ['in_progress', 'driver']];
  switch (status) {
    case 'requested': return start.slice(0, 1);
    case 'searching': return start;
    case 'assigned': return assigned.slice(0, 3);
    case 'arriving': return assigned;
    case 'arrived': return onTrip.slice(0, 5);
    case 'in_progress': return onTrip;
    case 'completed': return [...onTrip, ['completed', 'driver']];
    case 'no_captain': return [...start, ['no_captain', 'system']];
    case 'expired': return [['requested', 'rider'], ['expired', 'system']];
    case 'cancelled': return [...assigned, ['cancelled', 'rider']];
    case 'no_show': return [...onTrip.slice(0, 5), ['no_show', 'driver']];
    case 'emergency_ended': return [...onTrip, ['emergency_ended', 'admin']];
    default: return start;
  }
}

const HAS_DRIVER = new Set(['assigned', 'arriving', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_show', 'emergency_ended']);
const ENDED_BY: Record<string, string> = { completed: 'driver', no_captain: 'system', expired: 'system', cancelled: 'rider', no_show: 'driver', emergency_ended: 'admin' };

function sampleTrip(i: number, now: number): LocalTrip {
  const status = SAMPLE_STATUSES[i % SAMPLE_STATUSES.length];
  const created = now - (4 + i * 47) * MINUTE;
  const iso = (t: number) => new Date(t).toISOString();
  const tripId = `5f${(0x3a2100 + i * 4099).toString(16)}-7c1e-4b2a-9d3f-${(100000000000 + i * 7919).toString(16).padStart(12, '0')}`;
  const d = DRIVERS[i % DRIVERS.length];
  const hasDriver = HAS_DRIVER.has(status);
  const driver: RideTripPerson | null = hasDriver ? { userId: `u-d${i}`, driverId: `d-${1000 + (i % DRIVERS.length)}`, name: d[0] } : null;
  const rider: RideTripPerson = { userId: `u-r${i}`, driverId: null, name: RIDERS[i % RIDERS.length] };
  const steps = pathTo(status);
  const events: RideTripEvent[] = steps.map(([to, actor], k) => ({
    from: k === 0 ? null : steps[k - 1][0],
    to,
    actor,
    occurredAtUtc: iso(created + k * 70_000),
    reason: to === 'emergency_ended' ? 'بلاغ من الراكب عن سلوك غير آمن أثناء الرحلة.' : null,
  }));
  const changed = events[events.length - 1].occurredAtUtc;
  const fareHalalas = 1500 + ((i * 731) % 3400);
  const category = CATEGORIES[i % CATEGORIES.length];
  const pickup = PLACES[i % PLACES.length];
  const dropoff = PLACES[(i * 5 + 3) % PLACES.length];
  const live = RIDE_TRIP_LIVE_STATUSES.includes(status);
  const offers: RideTripOffer[] = status === 'requested' ? [] : [
    { offerId: `o-${i}-1`, driver: { userId: null, driverId: 'd-2001', name: 'أحمد الزهراني' }, waveNumber: 1, sentAtUtc: iso(created + 20_000), expiresAtUtc: iso(created + 35_000), closedAtUtc: iso(created + 31_000), status: 'declined', toPickupMeters: 1200, toPickupSeconds: 240 },
    { offerId: `o-${i}-2`, driver: { userId: null, driverId: 'd-2002', name: 'سلمان القرني' }, waveNumber: 1, sentAtUtc: iso(created + 20_000), expiresAtUtc: iso(created + 35_000), closedAtUtc: iso(created + 35_000), status: 'expired', toPickupMeters: 1650, toPickupSeconds: 300 },
    ...(hasDriver ? [{ offerId: `o-${i}-3`, driver, waveNumber: 2, sentAtUtc: iso(created + 52_000), expiresAtUtc: iso(created + 67_000), closedAtUtc: iso(created + 64_000), status: 'accepted', toPickupMeters: 800, toPickupSeconds: 180 } as RideTripOffer] : []),
  ];
  const item: RideTripListItem = {
    tripId,
    statusKey: status,
    statusText: null,
    isLive: live,
    createdAtUtc: iso(created),
    statusChangedAtUtc: changed,
    rider,
    driver,
    plateNumber: hasDriver ? d[1] : null,
    categoryKey: category,
    fareHalalas,
    paymentMethod: i % 3 === 1 ? 'card' : 'cash',
    pickupAddress: pickup,
    dropoffAddress: dropoff,
    endedBy: live ? null : ENDED_BY[status] ?? null,
    endReason: status === 'emergency_ended' ? events[events.length - 1].reason : null,
  };
  const detail: RideTripDetail = {
    trip: {
      tripId,
      statusKey: status,
      statusText: null,
      createdAtUtc: item.createdAtUtc,
      statusChangedAtUtc: changed,
      pickupAddress: pickup,
      dropoffAddress: dropoff,
      pickup: { latitude: 24.7216 + i * 0.003, longitude: 46.6833 - i * 0.002, address: pickup },
      dropoff: { latitude: 24.7536 + i * 0.002, longitude: 46.6553 + i * 0.003, address: dropoff },
      categoryKey: category,
      categoryName: null,
      fareHalalas,
      paymentMethod: item.paymentMethod,
      vehicle: hasDriver ? { make: d[2], model: d[3], color: 'أبيض', year: 2022, plateNumber: d[1] } : null,
      driverLocation: hasDriver ? { latitude: 24.7136 + i * 0.002, longitude: 46.6753 - i * 0.002, atUtc: live ? iso(now - 12_000) : changed } : null,
      etaSeconds: status === 'arriving' || status === 'assigned' ? 240 : null,
    },
    rider,
    driver,
    endReason: item.endReason,
    endedBy: item.endedBy,
    canEndForEmergency: RIDE_TRIP_EMERGENCY_STATUSES.includes(status),
    events,
    offers,
    money: {
      fareHalalas,
      fareExcludingVatHalalas: Math.round(fareHalalas / 1.15),
      vatHalalas: fareHalalas - Math.round(fareHalalas / 1.15),
      commissionHalalas: Math.round(Math.round(fareHalalas / 1.15) * 0.15),
      driverNetHalalas: Math.round(fareHalalas / 1.15) - Math.round(Math.round(fareHalalas / 1.15) * 0.15),
      commissionRuleId: 'platform:::2',
      commissionRuleScopeKey: 'platform',
      commissionRuleVersion: 2,
      charged: status === 'completed',
    },
    rating: status === 'completed'
      ? (i % 4 === 2
        ? { stars: 0, tags: [], comment: null, ratedAtUtc: null, skippedAtUtc: changed, exclusionKey: null, excludedAtUtc: null }
        : {
          stars: 4 + (i % 2), tags: ['safe_driving', 'clean_car'], comment: i % 2 ? 'الكابتن ملتزم بالوقت ومحترم.' : null,
          ratedAtUtc: iso(Date.parse(changed ?? '') + 120_000), skippedAtUtc: null, exclusionKey: null, excludedAtUtc: null,
        })
      : null,
  };
  // TAS-4127: one sample trip booked for someone else (the second in_progress one, so the trips the
  // tests pick by status stay as they were).
  if (i === PASSENGER_SAMPLE_INDEX) {
    detail.passenger = { name: 'أم سارة العتيبي', phoneMasked: '05****4567', messageStatusKey: 'sent', messagesLeft: 2 };
  }
  return { ...item, detail };
}

const PASSENGER_SAMPLE_INDEX = 5;
const PASSENGER_SAMPLE_PHONE = '+966551234567';

const fail = (status: number, errorCode: string, message: string) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message } });

const KNOWN_FILTERS = new Set<string>(['all', 'live', 'ended', ...RIDE_TRIP_STATUSES]);

/** In-memory stand-in for the relay (RIDE_TRIPS_LOCAL_DATA, and the unit tests). */
@Injectable()
export class RideTripsLocalService extends RideTripsApi {
  private trips: LocalTrip[];

  constructor() {
    super();
    const now = Date.now();
    this.trips = SAMPLE_STATUSES.map((_, i) => sampleTrip(i, now));
  }

  /** For the tests: the sample trips' ids, newest first. */
  ids(): string[] {
    return this.trips.map((t) => t.tripId);
  }

  list(q: RideTripsQuery): Observable<RideTripsPage> {
    return this.reply(() => {
      checkQuery(q);
      const term = q.search.trim().toLowerCase();
      const inDay = (utc: string | null, day: string, after: boolean) => {
        const riyadh = new Date(Date.parse(utc ?? '') + 3 * 3600_000).toISOString().slice(0, 10);
        return after ? riyadh >= day : riyadh <= day;
      };
      const matches = this.trips
        .filter((t) =>
          q.status === 'all' ? true
          : q.status === 'live' ? t.isLive
          : q.status === 'ended' ? !t.isLive
          : t.statusKey === q.status)
        .filter((t) => !q.from || inDay(t.createdAtUtc, q.from, true))
        .filter((t) => !q.to || inDay(t.createdAtUtc, q.to, false))
        .filter((t) => !term
          || t.tripId.toLowerCase() === term
          || (t.rider?.name ?? '').toLowerCase().includes(term)
          || (t.driver?.name ?? '').toLowerCase().includes(term)
          || (t.plateNumber ?? '').toLowerCase().replace(/\s+/g, '').includes(term.replace(/\s+/g, '')));
      const start = (q.pageNumber - 1) * q.pageSize;
      const live = this.trips.filter((t) => t.isLive);
      const count = (s: string) => live.filter((t) => t.statusKey === s).length;
      return {
        items: matches.slice(start, start + q.pageSize).map(({ detail: _d, ...item }) => ({ ...item })),
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: matches.length,
        totalPages: Math.max(1, Math.ceil(matches.length / q.pageSize)),
        live: {
          total: live.length,
          requested: count('requested'),
          searching: count('searching'),
          assigned: count('assigned'),
          arriving: count('arriving'),
          arrived: count('arrived'),
          inProgress: count('in_progress'),
        },
      };
    });
  }

  get(tripId: string): Observable<RideTripDetail> {
    return this.reply(() => structuredClone(this.find(tripId).detail));
  }

  emergencyEnd(tripId: string, reason: string): Observable<RideTripDetail> {
    return this.reply(() => {
      const text = (reason ?? '').trim();
      if (!text) throw fail(400, 'TRIP_REASON_REQUIRED', 'السبب مطلوب.');
      if (text.length > RIDE_TRIPS_RULES.reasonMax) throw fail(400, 'TRIP_REASON_TOO_LONG', 'السبب أطول من 500 حرف.');
      const t = this.find(tripId);
      // Sent twice: the second answers the trip as it is, nothing repeats.
      if (t.statusKey === 'emergency_ended') return structuredClone(t.detail);
      if (!RIDE_TRIP_EMERGENCY_STATUSES.includes(t.statusKey)) {
        throw fail(409, 'TRIP_INVALID_TRANSITION', 'لا يمكن إنهاء الرحلة في حالتها الحالية.');
      }
      const at = new Date().toISOString();
      t.detail.events = [...t.detail.events, { from: t.statusKey, to: 'emergency_ended', actor: 'admin', occurredAtUtc: at, reason: text }];
      t.statusKey = 'emergency_ended';
      t.isLive = false;
      t.statusChangedAtUtc = at;
      t.endedBy = 'admin';
      t.endReason = text;
      t.detail.trip = { ...t.detail.trip, statusKey: 'emergency_ended', statusChangedAtUtc: at, etaSeconds: null };
      t.detail.endReason = text;
      t.detail.endedBy = 'admin';
      t.detail.canEndForEmergency = false;
      return structuredClone(t.detail);
    });
  }

  passengerPhone(tripId: string): Observable<RideTripPassengerPhone> {
    return this.reply(() => {
      const passenger = this.trips.find((x) => x.tripId === tripId)?.detail.passenger;
      if (!passenger) throw fail(404, 'RIDE_PASSENGER_PHONE_NOT_KEPT', 'رقم الراكب غير محفوظ.');
      return { name: passenger.name, phone: PASSENGER_SAMPLE_PHONE };
    });
  }

  categories(): Observable<RidePricingOption[]> {
    // Sample data only (RIDE_TRIPS_LOCAL_DATA / unit tests); the relay reads the real list.
    return this.reply(() => [
      { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4 },
      { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4 },
      { code: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6 },
    ]);
  }

  private find(id: string): LocalTrip {
    const t = this.trips.find((x) => x.tripId === id);
    if (!t) throw fail(404, 'TRIP_NOT_FOUND', 'الرحلة غير موجودة.');
    return t;
  }

  /** Runs `work` after the delay; a thrown HttpErrorResponse becomes the observable's error. */
  private reply<T>(work: () => T): Observable<T> {
    return timer(LOCAL_DELAY_MS).pipe(
      mergeMap(() => defer(() => {
        try {
          return of(work());
        } catch (err) {
          return throwError(() => err);
        }
      }))
    );
  }
}

/** The relay's filter rules (ADMIN_TRIPS_FILTER_INVALID). */
function checkQuery(q: RideTripsQuery): void {
  const bad = () => fail(400, 'ADMIN_TRIPS_FILTER_INVALID', 'الفلتر غير صحيح.');
  if (!KNOWN_FILTERS.has(q.status)) throw bad();
  if ((q.from && !isDay(q.from)) || (q.to && !isDay(q.to))) throw bad();
  if (q.from && q.to && (q.from > q.to || daysInRange(q.from, q.to) > RIDE_TRIPS_RULES.rangeMaxDays)) throw bad();
  if (q.search.trim().length > RIDE_TRIPS_RULES.searchMax) throw bad();
}
