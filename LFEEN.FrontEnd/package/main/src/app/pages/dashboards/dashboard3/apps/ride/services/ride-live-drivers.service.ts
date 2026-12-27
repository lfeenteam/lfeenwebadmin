import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideDriversServiceStatus } from '../interfaces/ride-drivers.model';
import {
  RIDE_LIVE_FILTERS, RIDE_LIVE_NO_ZONE, RIDE_LIVE_RULES, RideLiveBounds, RideLiveDriver, RideLiveMapAnswer, RideLiveMapQuery,
  RideLivePage, RideLiveQuery, RideLiveZoneCount, RideLiveZonesPage, RideLiveZonesQuery,
} from '../interfaces/ride-live-drivers.model';
import { toServiceStatus } from '../utils/ride-drivers-normalize';
import { mapAnswerFromLivePage, pageZones, toLiveMapAnswer, toLivePage, toLiveZonesPage } from '../utils/ride-live-drivers-normalize';

/**
 * TAS-3542: true = the live map works on local sample data with no request to the admin API (a demo,
 * or while the relay is down). The relay api/admin/ride/drivers/live is built, so this stays false.
 */
export const RIDE_LIVE_LOCAL_DATA = false;

/** What the live map needs, from the relay or from local data. Read only. */
export abstract class RideLiveDriversApi {
  /** Whether Lfeen Ride is connected (the captains pages' status endpoint). */
  abstract status(): Observable<RideDriversServiceStatus>;
  abstract live(query: RideLiveQuery): Observable<RideLivePage>;
  /** TAS-3861: zone counts, paged and searched by the relay (drivers/live/zones). */
  abstract zones(query: RideLiveZonesQuery): Observable<RideLiveZonesPage>;
  /** TAS-3861: every captain with a location for the map, inside the bounds when given (drivers/live/map). */
  abstract map(query: RideLiveMapQuery): Observable<RideLiveMapAnswer>;
}

/** Degrees sent to the relay: 6 decimals (~10 cm) keep the URL short. */
const deg = (n: number): string => String(Math.round(n * 1e6) / 1e6);

/** The admin API relay. */
@Injectable()
export class RideLiveDriversHttpService extends RideLiveDriversApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

  status(): Observable<RideDriversServiceStatus> {
    return this.http.get<unknown>(`${this.base}/status`).pipe(map(toServiceStatus));
  }

  live(q: RideLiveQuery): Observable<RideLivePage> {
    let params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    if (q.zone) params = params.set('zone', q.zone);
    const search = q.search.trim();
    if (search) params = params.set('search', search);
    return this.http.get<unknown>(`${this.base}/live`, { params }).pipe(map((raw) => toLivePage(raw, q)));
  }

  zones(q: RideLiveZonesQuery): Observable<RideLiveZonesPage> {
    let params = new HttpParams().set('pageNumber', String(q.pageNumber)).set('pageSize', String(q.pageSize));
    const search = q.search.trim();
    if (search) params = params.set('search', search);
    return this.http.get<unknown>(`${this.base}/live/zones`, { params }).pipe(map((raw) => toLiveZonesPage(raw, q)));
  }

  map(q: RideLiveMapQuery): Observable<RideLiveMapAnswer> {
    let params = new HttpParams().set('status', q.status);
    if (q.zone) params = params.set('zone', q.zone);
    const search = q.search.trim();
    if (search) params = params.set('search', search);
    // The relay takes the four bounds together or none of them.
    if (q.bounds) {
      params = params
        .set('north', deg(q.bounds.north)).set('south', deg(q.bounds.south))
        .set('east', deg(q.bounds.east)).set('west', deg(q.bounds.west));
    }
    return this.http.get<unknown>(`${this.base}/live/map`, { params }).pipe(map(toLiveMapAnswer));
  }
}

// ── Local sample data ─────────────────────────────────────────────────────────

const LATENCY_MS = 250;

function fail(status: number, errorCode: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { success: false, errorCode, message: errorCode, data: null } }));
}

const ZONES: RideLiveZoneCount[] = [
  { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam', online: 0, busy: 0 },
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', online: 0, busy: 0 },
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 0, busy: 0 },
];

type Sample = [id: string, ar: string, en: string, availability: 'online' | 'busy', lat: number | null, lng: number | null,
  heading: number, heard: number | null, zone: string | null, plate: string, make: string, model: string, color: string,
  category: string | null, trip: string | null];

const SAMPLES: Sample[] = [
  ['d1', 'خالد العتيبي', 'Khalid Alotaibi', 'busy', 24.7113, 46.6744, 200, 3, 'riyadh', 'أ ب ج 4521', 'Toyota', 'Camry', 'White', 'economy', 't-88231'],
  ['d2', 'سارة القحطاني', 'Sara Alqahtani', 'online', 24.6981, 46.6853, 90, 2, 'riyadh', 'ر س ط 1187', 'Hyundai', 'Elantra', 'Silver', 'economy', null],
  ['d3', 'فهد الشمري', 'Fahad Alshammari', 'online', 24.7262, 46.6551, 270, 4, 'riyadh', 'ل ك ع 9003', 'Lexus', 'ES', 'Black', 'premium', null],
  ['d4', 'نوف العنزي', 'Nouf Alanazi', 'busy', 24.6861, 46.7212, 45, 5, 'riyadh', 'ن ه و 3310', 'Kia', 'K5', 'Grey', 'economy', 't-88244'],
  ['d5', 'ماجد الشهري', 'Majed Alshehri', 'online', 24.6735, 46.6942, 0, 47, 'riyadh', 'م ج د 7741', 'Nissan', 'Altima', 'White', 'economy', null],
  ['d6', 'ليلى المطيري', 'Laila Almutairi', 'busy', 24.7401, 46.6303, 160, 1, 'riyadh', 'ط ي ل 5520', 'Toyota', 'Corolla', 'White', 'economy', 't-88219'],
  ['d7', 'عبدالرحمن الدوسري', 'Abdulrahman Aldosari', 'online', 24.6638, 46.7120, 315, 6, 'riyadh', 'ع ب د 2208', 'GMC', 'Yukon', 'Black', 'family', null],
  ['d8', 'تركي الحربي', 'Turki Alharbi', 'online', 21.5433, 39.1728, 120, 2, 'jeddah', 'ت ر ك 6634', 'Hyundai', 'Sonata', 'Blue', 'economy', null],
  ['d9', 'ريم السبيعي', 'Reem Alsubaie', 'busy', 21.5610, 39.1561, 230, 9, 'jeddah', 'ر ي م 4419', 'Chevrolet', 'Malibu', 'Silver', 'economy', 't-88250'],
  ['d10', 'سلطان الغامدي', 'Sultan Alghamdi', 'online', null, null, 0, null, null, 'س ل ط 8102', 'Toyota', 'Yaris', 'Red', null, null],
];

const CATEGORIES: Record<string, [string, string]> = {
  economy: ['اقتصادي', 'Economy'], premium: ['فاخر', 'Premium'], family: ['عائلي', 'Family'],
};

function sample(s: Sample, now: number): RideLiveDriver {
  const [driverId, nameAr, nameEn, availability, latitude, longitude, heading, heard, zone, plateNumber, vehicleMake, vehicleModel, vehicleColor, category, trip] = s;
  const z = ZONES.find((x) => x.code === zone) ?? null;
  const c = category ? CATEGORIES[category] : null;
  const heardAt = heard === null ? null : new Date(now - heard * 1000).toISOString();
  return {
    driverId, userId: `u-${driverId}`, nameAr, nameEn, availability,
    availabilityChangedAtUtc: new Date(now - 12 * 60_000).toISOString(),
    latitude, longitude, headingDegrees: latitude === null ? null : heading,
    speedKmh: latitude === null ? null : availability === 'busy' ? 42 : 0, accuracyMeters: latitude === null ? null : 8,
    locationRecordedAtUtc: heardAt, heardAtUtc: heardAt, heardSecondsAgo: heard,
    isStale: heard === null || heard > RIDE_LIVE_RULES.staleAfterSeconds,
    zoneCode: z?.code ?? null, zoneNameAr: z?.nameAr ?? null, zoneNameEn: z?.nameEn ?? null,
    plateNumber, vehicleMake, vehicleModel, vehicleColor,
    categoryKey: category, categoryNameAr: c?.[0] ?? null, categoryNameEn: c?.[1] ?? null,
    currentTripId: availability === 'busy' ? trip : null,
  };
}

function inBounds(d: RideLiveDriver, b: RideLiveBounds): boolean {
  if (d.latitude === null || d.longitude === null) return false;
  const lngOk = b.west <= b.east ? d.longitude >= b.west && d.longitude <= b.east : d.longitude >= b.west || d.longitude <= b.east;
  return d.latitude >= b.south && d.latitude <= b.north && lngOk;
}

/** Local sample source (same filters, order and error codes as the relay). */
@Injectable()
export class RideLiveDriversLocalService extends RideLiveDriversApi {
  status(): Observable<RideDriversServiceStatus> {
    return this.later(() => of({ enabled: true }));
  }

  live(q: RideLiveQuery): Observable<RideLivePage> {
    return this.later(() => {
      if (!this.validFilters(q)) return fail(400, 'VALIDATION_ERROR');
      const now = Date.now();
      const all = SAMPLES.map((s) => sample(s, now));
      const items = this.filtered(all, q);
      const start = (q.pageNumber - 1) * q.pageSize;
      return of({
        summary: {
          total: all.length,
          online: all.filter((d) => d.availability === 'online').length,
          busy: all.filter((d) => d.availability === 'busy').length,
          stale: all.filter((d) => d.isStale).length,
          noLocation: all.filter((d) => d.latitude === null).length,
          outsideZones: all.filter((d) => d.latitude !== null && !d.zoneCode).length,
          zones: this.zoneCounts(all),
        },
        items: items.slice(start, start + q.pageSize),
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        totalCount: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / q.pageSize)),
        isCapped: false,
        locationsAvailable: true,
        staleAfterSeconds: RIDE_LIVE_RULES.staleAfterSeconds,
        generatedAtUtc: new Date(now).toISOString(),
      });
    });
  }

  zones(q: RideLiveZonesQuery): Observable<RideLiveZonesPage> {
    return this.later(() => {
      if (q.pageNumber < 1 || q.pageSize < 1 || q.pageSize > 100 || q.search.length > RIDE_LIVE_RULES.searchMax) {
        return fail(400, 'VALIDATION_ERROR');
      }
      const all = SAMPLES.map((s) => sample(s, Date.now()));
      return of(pageZones(this.zoneCounts(all), q));
    });
  }

  map(q: RideLiveMapQuery): Observable<RideLiveMapAnswer> {
    return this.later(() => {
      const b = q.bounds;
      if (!this.validFilters(q) || (b && !(b.north >= b.south && Math.abs(b.north) <= 90 && Math.abs(b.south) <= 90))) {
        return fail(400, 'VALIDATION_ERROR');
      }
      const now = Date.now();
      const items = this.filtered(SAMPLES.map((s) => sample(s, now)), q).filter((d) => !b || inBounds(d, b));
      const answer = mapAnswerFromLivePage({
        summary: { total: 0, online: 0, busy: 0, stale: 0, noLocation: 0, outsideZones: 0, zones: [] },
        items, pageNumber: 1, pageSize: items.length, totalCount: items.length, totalPages: 1, isCapped: false,
        locationsAvailable: true, staleAfterSeconds: RIDE_LIVE_RULES.staleAfterSeconds, generatedAtUtc: new Date(now).toISOString(),
      });
      return of(answer);
    });
  }

  private validFilters(q: Pick<RideLiveQuery, 'status' | 'zone' | 'search'>): boolean {
    const zoneOk = !q.zone || q.zone === RIDE_LIVE_NO_ZONE || ZONES.some((z) => z.code === q.zone);
    return (RIDE_LIVE_FILTERS as readonly string[]).includes(q.status) && zoneOk && q.search.length <= RIDE_LIVE_RULES.searchMax;
  }

  /** The relay's filters and order: newest location first, no location last. */
  private filtered(all: RideLiveDriver[], q: Pick<RideLiveQuery, 'status' | 'zone' | 'search'>): RideLiveDriver[] {
    const term = q.search.trim().toLowerCase();
    return all
      .filter((d) => q.status === 'all' || (q.status === 'stale' ? d.isStale : d.availability === q.status))
      .filter((d) => !q.zone || (q.zone === RIDE_LIVE_NO_ZONE ? !d.zoneCode : d.zoneCode === q.zone))
      .filter((d) => !term || [d.nameAr, d.nameEn, d.plateNumber].some((v) => (v ?? '').toLowerCase().includes(term)))
      .sort((a, b) => (a.heardSecondsAgo ?? Infinity) - (b.heardSecondsAgo ?? Infinity));
  }

  private zoneCounts(all: RideLiveDriver[]): RideLiveZoneCount[] {
    return ZONES.map((z) => ({
      ...z,
      online: all.filter((d) => d.zoneCode === z.code && d.availability === 'online').length,
      busy: all.filter((d) => d.zoneCode === z.code && d.availability === 'busy').length,
    }));
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}
