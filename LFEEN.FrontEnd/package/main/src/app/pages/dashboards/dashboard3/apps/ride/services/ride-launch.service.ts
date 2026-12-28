import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, concat, defer, last, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideCityFeatures, RideLaunchFlags } from '../interfaces/ride-launch.model';
import { normalizeCityFeatures, normalizeLaunchFlags } from '../utils/ride-launch-normalize';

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
} as const;

export abstract class RideLaunchApi {
  abstract cityFeatures(): Observable<RideCityFeatures>;
  /** Writes one row (zoneCode null = the platform row). */
  abstract setCityFeatures(body: Record<string, unknown>): Observable<unknown>;
  abstract launchFlags(): Observable<RideLaunchFlags>;
  /** Writes one change; a flags-shaped API may take more than one body, sent one after another. */
  abstract setLaunchFlags(bodies: Record<string, unknown>[]): Observable<unknown>;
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

  setLaunchFlags(bodies: Record<string, unknown>[]): Observable<unknown> {
    if (!bodies.length) return throwError(() => new Error('nothing to send'));
    return concat(...bodies.map((b) => this.http.put(this.base + RIDE_LAUNCH_PATHS.launchFlags, b))).pipe(last());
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
  private flags: Record<string, unknown>[] = [
    { zoneCode: 'jeddah', cashEnabled: true, transferEnabled: true, cardEnabled: false, updatedAtUtc: '2026-12-12T09:00:00Z', updatedBy: 'Super Admin' },
  ];

  cityFeatures(): Observable<RideCityFeatures> {
    return this.reply(() => normalizeCityFeatures(this.features.map((r) => ({ ...r }))));
  }

  setCityFeatures(body: Record<string, unknown>): Observable<unknown> {
    return this.reply(() => this.upsert(this.features, body));
  }

  launchFlags(): Observable<RideLaunchFlags> {
    return this.reply(() => normalizeLaunchFlags({ items: this.flags.map((r) => ({ ...r })), cardAvailable: true }));
  }

  setLaunchFlags(bodies: Record<string, unknown>[]): Observable<unknown> {
    return this.reply(() => bodies.map((b) => this.upsert(this.flags, b)).pop());
  }

  private upsert(rows: Record<string, unknown>[], body: Record<string, unknown>): Record<string, unknown> {
    const stamp = { updatedAtUtc: new Date().toISOString(), updatedBy: 'Super Admin' };
    const row = rows.find((r) => r['zoneCode'] === (body['zoneCode'] ?? null));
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
