import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_ZONE_RULES, RideVehicleCategory, RideVehicleCategoryCreate, RideVehicleCategoryUpdate,
  RideZone, RideZoneCreate, RideZoneUpdate, RideZonesErrorCode, RideZonesStatus,
} from '../interfaces/ride-zones.model';

/**
 * TAS-3541: true = the page works on local sample data, with no request to the admin API, so it
 * can be built and tested before api/admin/ride/zones is live. Set it to false to use the API
 * (same calls the guide lists). The local source checks the same rules and returns the same
 * error codes as Ride, so the page behaves the same either way.
 */
export const RIDE_ZONES_LOCAL_DATA = false;

/** What the zones page needs, from the API or from local data. */
export abstract class RideZonesApi {
  abstract status(): Observable<RideZonesStatus>;
  abstract listZones(): Observable<RideZone[]>;
  abstract createZone(body: RideZoneCreate): Observable<RideZone>;
  abstract updateZone(code: string, body: RideZoneUpdate): Observable<RideZone>;
  abstract listCategories(): Observable<RideVehicleCategory[]>;
  abstract createCategory(body: RideVehicleCategoryCreate): Observable<RideVehicleCategory>;
  abstract updateCategory(key: string, body: RideVehicleCategoryUpdate): Observable<RideVehicleCategory>;
}

/** The admin API relay. Writes are sent once (no retry); the code or key goes in its own URL segment. */
@Injectable()
export class RideZonesHttpService extends RideZonesApi {
  private http = inject(HttpClient);
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;
  private categoriesUrl = `${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`;

  status(): Observable<RideZonesStatus> {
    return this.http.get<RideZonesStatus>(`${this.zonesUrl}/status`);
  }

  listZones(): Observable<RideZone[]> {
    return this.http.get<RideZone[]>(this.zonesUrl);
  }

  createZone(body: RideZoneCreate): Observable<RideZone> {
    return this.http.post<RideZone>(this.zonesUrl, body);
  }

  updateZone(code: string, body: RideZoneUpdate): Observable<RideZone> {
    return this.http.put<RideZone>(`${this.zonesUrl}/${encodeURIComponent(code)}`, body);
  }

  listCategories(): Observable<RideVehicleCategory[]> {
    return this.http.get<RideVehicleCategory[]>(this.categoriesUrl);
  }

  createCategory(body: RideVehicleCategoryCreate): Observable<RideVehicleCategory> {
    return this.http.post<RideVehicleCategory>(this.categoriesUrl, body);
  }

  updateCategory(key: string, body: RideVehicleCategoryUpdate): Observable<RideVehicleCategory> {
    return this.http.put<RideVehicleCategory>(`${this.categoriesUrl}/${encodeURIComponent(key)}`, body);
  }
}

const SAMPLE_ZONES: RideZone[] = [
  { code: 'dammam', nameAr: 'الدمام والخبر', nameEn: 'Dammam & Khobar', centerLatitude: 26.3, centerLongitude: 50.15, radiusMeters: 30000, isActive: true, updatedAtUtc: '2026-12-15T10:10:00Z' },
  { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', centerLatitude: 21.5433, centerLongitude: 39.1728, radiusMeters: 30000, isActive: true, updatedAtUtc: '2026-12-14T08:20:00Z' },
  { code: 'makkah', nameAr: 'مكة المكرمة', nameEn: 'Makkah', centerLatitude: 21.3891, centerLongitude: 39.8579, radiusMeters: 20000, isActive: false, updatedAtUtc: '2026-12-10T11:05:00Z' },
  { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', centerLatitude: 24.7136, centerLongitude: 46.6753, radiusMeters: 40000, isActive: true, updatedAtUtc: '2026-12-16T09:30:00Z' },
  { code: 'riyadh_airport', nameAr: 'مطار الملك خالد', nameEn: 'King Khalid Airport', centerLatitude: 24.9576, centerLongitude: 46.6988, radiusMeters: 6000, isActive: true, updatedAtUtc: '2026-12-16T09:45:00Z' },
];

const SAMPLE_CATEGORIES: RideVehicleCategory[] = [
  { key: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4, sortOrder: 1, isActive: true, updatedAtUtc: '2026-12-16T09:30:00Z' },
  { key: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4, sortOrder: 2, isActive: true, updatedAtUtc: '2026-12-16T09:32:00Z' },
  { key: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6, sortOrder: 3, isActive: true, updatedAtUtc: '2026-12-15T12:00:00Z' },
  { key: 'luxury', nameAr: 'فاخر', nameEn: 'Luxury', seats: 4, sortOrder: 4, isActive: false, updatedAtUtc: '2026-12-12T14:45:00Z' },
];

/** Network-like delay for the local source, so loading states show the way they will on the API. */
const LOCAL_DELAY_MS = 350;

/**
 * In-memory stand-in for the relay (TAS-3541, while RIDE_ZONES_LOCAL_DATA is on): same shapes,
 * same rules, same error codes and statuses. Data lives for the page session only.
 */
@Injectable()
export class RideZonesLocalService extends RideZonesApi {
  private zones: RideZone[] = SAMPLE_ZONES.map((z) => ({ ...z }));
  private categories: RideVehicleCategory[] = SAMPLE_CATEGORIES.map((c) => ({ ...c }));

  status(): Observable<RideZonesStatus> {
    return this.reply(() => ({ enabled: true }));
  }

  listZones(): Observable<RideZone[]> {
    return this.reply(() => this.sortedZones());
  }

  createZone(body: RideZoneCreate): Observable<RideZone> {
    return this.reply(() => {
      if (!RIDE_ZONE_RULES.codePattern.test(body.code ?? '')) throw fail(400, 'ZONE_CODE_INVALID');
      if (this.zones.some((z) => z.code === body.code)) throw fail(409, 'ZONE_CODE_TAKEN');
      const zone: RideZone = {
        code: body.code,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        centerLatitude: body.centerLatitude,
        centerLongitude: body.centerLongitude,
        radiusMeters: body.radiusMeters,
        isActive: body.isActive ?? true,
        updatedAtUtc: new Date().toISOString(),
      };
      checkZone(zone);
      this.zones.push(zone);
      return { ...zone };
    });
  }

  updateZone(code: string, body: RideZoneUpdate): Observable<RideZone> {
    return this.reply(() => {
      const current = this.zones.find((z) => z.code === code);
      if (!current) throw fail(404, 'ZONE_NOT_FOUND');
      const next: RideZone = { ...current, ...defined(body), code: current.code, updatedAtUtc: new Date().toISOString() };
      checkZone(next);
      Object.assign(current, next);
      return { ...current };
    });
  }

  listCategories(): Observable<RideVehicleCategory[]> {
    return this.reply(() => this.sortedCategories());
  }

  createCategory(body: RideVehicleCategoryCreate): Observable<RideVehicleCategory> {
    return this.reply(() => {
      if (!RIDE_ZONE_RULES.codePattern.test(body.key ?? '')) throw fail(400, 'CATEGORY_KEY_INVALID');
      if (this.categories.some((c) => c.key === body.key)) throw fail(409, 'CATEGORY_KEY_TAKEN');
      const category: RideVehicleCategory = {
        key: body.key,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        seats: body.seats,
        sortOrder: body.sortOrder,
        isActive: body.isActive ?? true,
        updatedAtUtc: new Date().toISOString(),
      };
      checkCategory(category);
      this.categories.push(category);
      return { ...category };
    });
  }

  updateCategory(key: string, body: RideVehicleCategoryUpdate): Observable<RideVehicleCategory> {
    return this.reply(() => {
      const current = this.categories.find((c) => c.key === key);
      if (!current) throw fail(404, 'CATEGORY_NOT_FOUND');
      const next: RideVehicleCategory = { ...current, ...defined(body), key: current.key, updatedAtUtc: new Date().toISOString() };
      checkCategory(next);
      Object.assign(current, next);
      return { ...current };
    });
  }

  private sortedZones(): RideZone[] {
    return this.zones.map((z) => ({ ...z })).sort((a, b) => a.code.localeCompare(b.code));
  }

  private sortedCategories(): RideVehicleCategory[] {
    return this.categories
      .map((c) => ({ ...c }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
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

/** Body fields that were sent (undefined / null keep the current value, like Ride). */
function defined<T extends object>(body: T): Partial<T> {
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

function nameOk(value: string | null | undefined): boolean {
  const text = (value ?? '').trim();
  return !!text && text.length <= RIDE_ZONE_RULES.nameMax && !RIDE_ZONE_RULES.nameForbidden.test(text);
}

function checkZone(zone: RideZone): void {
  if (!nameOk(zone.nameAr) || !nameOk(zone.nameEn)) throw fail(400, 'ZONE_NAME_REQUIRED');
  const lat = zone.centerLatitude;
  const lng = zone.centerLongitude;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw fail(400, 'ZONE_POINT_INVALID');
  }
  const r = zone.radiusMeters;
  if (!Number.isFinite(r) || r < RIDE_ZONE_RULES.radiusMinMeters || r > RIDE_ZONE_RULES.radiusMaxMeters) {
    throw fail(400, 'ZONE_RADIUS_INVALID');
  }
}

function checkCategory(category: RideVehicleCategory): void {
  if (!nameOk(category.nameAr) || !nameOk(category.nameEn)) throw fail(400, 'CATEGORY_NAME_REQUIRED');
  const s = category.seats;
  if (!Number.isInteger(s) || s < RIDE_ZONE_RULES.seatsMin || s > RIDE_ZONE_RULES.seatsMax) throw fail(400, 'CATEGORY_SEATS_INVALID');
  const o = category.sortOrder;
  if (!Number.isInteger(o) || o < RIDE_ZONE_RULES.sortOrderMin || o > RIDE_ZONE_RULES.sortOrderMax) {
    throw fail(400, 'CATEGORY_SORT_ORDER_INVALID');
  }
}

/** The admin panel's error body, as the relay returns it. */
function fail(status: number, errorCode: RideZonesErrorCode): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { success: false, message: errorCode, errorCode, data: null } });
}
