import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideCityFeatures, RideLaunchFlags } from '../interfaces/ride-launch.model';
import { cardAvailableOf, normalizeCityFeatures, normalizeLaunchFlags } from '../utils/ride-launch-normalize';

/**
 * TAS-3726: true = the page works on local sample data (no request for city features and payment
 * methods), to try the page before the relay is live. The city on / off still goes through
 * RideZonesApi. Off = the admin API relay.
 */
export const RIDE_LAUNCH_LOCAL_DATA = false;

/**
 * The relay paths (lfeenAdminAPI RideZonesController, next to zones and vehicle-categories). Check
 * them against Documentation/Ride/RIDE_ZONES_CATEGORIES_ADMIN_AR.md; they are only written here.
 */
export const RIDE_LAUNCH_PATHS = {
  cityFeatures: '/api/admin/ride/city-features',
  launchFlags: '/api/admin/ride/launch-flags',
  /** cardGatewayConfigured / cardEffectivelyAvailable; RideFinance.View, not the zones permission. */
  paymentSettings: '/api/admin/ride/payment-settings',
} as const;

export abstract class RideLaunchApi {
  abstract cityFeatures(): Observable<RideCityFeatures>;
  /** Writes one row (zoneCode null = the platform row). */
  abstract setCityFeatures(body: Record<string, unknown>): Observable<unknown>;
  abstract launchFlags(): Observable<RideLaunchFlags>;
  /** Writes one launch-flags row: { zoneCode, categoryKey, paymentMethod, isEnabled }. */
  abstract setLaunchFlag(body: Record<string, unknown>): Observable<unknown>;
  /** Whether cards can really be offered (Lfeen Payments linked); null = unknown, never an error. */
  abstract cardAvailable(): Observable<boolean | null>;
}

/** The admin API relay. Writes are sent once (no retry). */
@Injectable()
export class RideLaunchHttpService extends RideLaunchApi {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl;

  cityFeatures(): Observable<RideCityFeatures> {
    return this.http.get<unknown>(this.base + RIDE_LAUNCH_PATHS.cityFeatures).pipe(map(normalizeCityFeatures));
  }

  setCityFeatures(body: Record<string, unknown>): Observable<unknown> {
    return this.http.put(this.base + RIDE_LAUNCH_PATHS.cityFeatures, body);
  }

  launchFlags(): Observable<RideLaunchFlags> {
    return this.http.get<unknown>(this.base + RIDE_LAUNCH_PATHS.launchFlags).pipe(map(normalizeLaunchFlags));
  }

  setLaunchFlag(body: Record<string, unknown>): Observable<unknown> {
    return this.http.put(this.base + RIDE_LAUNCH_PATHS.launchFlags, body);
  }

  cardAvailable(): Observable<boolean | null> {
    return this.http.get<unknown>(this.base + RIDE_LAUNCH_PATHS.paymentSettings).pipe(map(cardAvailableOf), catchError(() => of(null)));
  }
}

const LOCAL_DELAY_MS = 300;

/** In-memory stand-in (RIDE_LAUNCH_LOCAL_DATA): the same JSON the relay is read as, kept for the page session. */
@Injectable()
export class RideLaunchLocalService extends RideLaunchApi {
  private features: Record<string, unknown>[] = [
    { zoneCode: null, chatEnabled: true, shareEnabled: true, sosEnabled: true, updatedAtUtc: '2026-12-02T07:15:00Z', updatedBy: 'Super Admin' },
    { zoneCode: 'jeddah', chatEnabled: false, shareEnabled: true, sosEnabled: true, updatedAtUtc: '2026-12-14T13:20:00Z', updatedBy: 'Super Admin' },
  ];
  // The relay's own shape: one row per (zone, category, payment method); null = any.
  private flags: Record<string, unknown>[] = [
    { flagId: 'f1', zoneCode: 'jeddah', categoryKey: null, paymentMethod: 'card', isEnabled: false, isPilot: false, updatedAtUtc: '2026-12-12T09:00:00Z', updatedBy: 'Super Admin' },
    // A category row: it doesn't decide the city as a whole.
    { flagId: 'f2', zoneCode: 'riyadh', categoryKey: 'comfort', paymentMethod: null, isEnabled: true, isPilot: true, updatedAtUtc: '2026-12-10T09:00:00Z', updatedBy: 'Super Admin' },
  ];

  cityFeatures(): Observable<RideCityFeatures> {
    return this.reply(() => normalizeCityFeatures(this.features.map((r) => ({ ...r }))));
  }

  setCityFeatures(body: Record<string, unknown>): Observable<unknown> {
    return this.reply(() => this.upsert(this.features, body));
  }

  launchFlags(): Observable<RideLaunchFlags> {
    return this.reply(() => normalizeLaunchFlags(this.flags.map((r) => ({ ...r }))));
  }

  setLaunchFlag(body: Record<string, unknown>): Observable<unknown> {
    return this.reply(() => this.upsert(this.flags, body, ['zoneCode', 'categoryKey', 'paymentMethod']));
  }

  cardAvailable(): Observable<boolean | null> {
    return this.reply(() => true);
  }

  /** A row is one scope: city-features by zone; launch-flags by zone, category and method. */
  private upsert(rows: Record<string, unknown>[], body: Record<string, unknown>, keys = ['zoneCode']): Record<string, unknown> {
    const stamp = { updatedAtUtc: new Date().toISOString(), updatedBy: 'Super Admin' };
    const row = rows.find((r) => keys.every((k) => (r[k] ?? null) === (body[k] ?? null)));
    if (row) return Object.assign(row, body, stamp);
    const added = { ...body, zoneCode: body['zoneCode'] ?? null, ...stamp };
    rows.push(added);
    return added;
  }

  private reply<T>(work: () => T): Observable<T> {
    return timer(LOCAL_DELAY_MS).pipe(mergeMap(() => defer(() => {
      try {
        return of(work());
      } catch (err) {
        return throwError(() => err);
      }
    })));
  }
}
