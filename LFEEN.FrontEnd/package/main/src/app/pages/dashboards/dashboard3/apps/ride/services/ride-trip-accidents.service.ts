import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideTripAccident, RideTripAccidentsPage } from '../interfaces/ride-safety.model';
import { toAccidentsPage } from '../utils/ride-safety-normalize';

/**
 * TAS-4113: true = the accident records come from local sample data (a demo, or while the relay is
 * down). The relay api/admin/ride/trip-accidents is built (lfeenAdminAPI, REL-1050), so this stays false.
 */
export const RIDE_TRIP_ACCIDENTS_LOCAL_DATA = false;

export const RIDE_TRIP_ACCIDENTS_PAGE_SIZE = 20;

/**
 * What a captain recorded after an accident (photos and a note), read only, RideSafety.View.
 * The SOS report's page gets the records inside its details; the trip page asks for them by trip.
 */
export abstract class RideTripAccidentsApi {
  /** Newest first. An unknown trip answers an empty list, not an error. */
  abstract list(tripId: string, pageNumber?: number): Observable<RideTripAccidentsPage>;
  /** The photo file itself (it needs the admin's token, so it can't be an <img src> to the API). */
  abstract photo(accidentId: string, photoId: string): Observable<Blob>;
}

/** The admin API relay. Ids are URL-encoded. */
@Injectable()
export class RideTripAccidentsHttpService extends RideTripAccidentsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/trip-accidents`;

  list(tripId: string, pageNumber = 1): Observable<RideTripAccidentsPage> {
    const q = { pageNumber, pageSize: RIDE_TRIP_ACCIDENTS_PAGE_SIZE };
    const params = new HttpParams().set('tripId', tripId).set('pageNumber', String(q.pageNumber)).set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toAccidentsPage(raw, q)));
  }

  photo(accidentId: string, photoId: string): Observable<Blob> {
    return this.http.get(`${this.base}/${encodeURIComponent(accidentId)}/photos/${encodeURIComponent(photoId)}`, { responseType: 'blob' });
  }
}

// ── Local sample data ─────────────────────────────────────────────────────────

const LATENCY_MS = 250;

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** A plain grey picture standing in for a captain's photo. */
const SAMPLE_PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#8d9298"/>' +
  '<rect y="300" width="640" height="180" fill="#4a4d51"/><rect x="120" y="170" width="400" height="160" rx="40" fill="#d6d6d0"/></svg>';

/** Local sample source, with the relay's rules (newest first, unknown trip = empty, missing photo = 404). */
@Injectable()
export class RideTripAccidentsLocalService extends RideTripAccidentsApi {
  private records: RideTripAccident[] = [
    {
      accidentId: 'a91c4d2e-7b3f-4e1a-9c5d-6f7a8b9c0d11', tripId: '21a07b11-3e2f-4a5b-9c8d-1f2e3d4c5b6a',
      driverUserId: 'd2', driverName: 'فهد الدوسري', tripStatusAtReport: 'in_progress',
      occurredAtUtc: ago(2.5), reportedAtUtc: ago(0.5), detected: true, latitude: 24.7743, longitude: 46.6386,
      note: 'اصطدام خفيف من الخلف عند الإشارة، ولا توجد إصابات.', sosIncidentId: '7f1c9a33-2d6e-4b7f-8c22-3b0a7d2f1e02',
      photos: [{ photoId: 'p1', addedAtUtc: ago(0.55) }, { photoId: 'p2', addedAtUtc: ago(0.52) }],
    },
    {
      accidentId: 'b72e5f3a-8c4d-4f2b-8d6e-7a8b9c0d1e22', tripId: '2146a1e4-5a6b-4c7d-9e8f-3a4b5c6d7e8f',
      driverUserId: 'd4', driverName: 'بندر السبيعي', tripStatusAtReport: 'completed',
      occurredAtUtc: ago(150), reportedAtUtc: ago(146), detected: false, latitude: null, longitude: null,
      note: null, sosIncidentId: null, photos: [],
    },
  ];

  list(tripId: string, pageNumber = 1): Observable<RideTripAccidentsPage> {
    return this.later(() => {
      const t = (s: string | null) => Date.parse(s ?? '') || 0;
      const items = this.records.filter((r) => !tripId || r.tripId === tripId).sort((a, b) => t(b.reportedAtUtc) - t(a.reportedAtUtc));
      const size = RIDE_TRIP_ACCIDENTS_PAGE_SIZE;
      return of({
        items: items.slice((pageNumber - 1) * size, pageNumber * size),
        totalCount: items.length,
        pageNumber,
        pageSize: size,
        totalPages: Math.max(1, Math.ceil(items.length / size)),
      });
    });
  }

  photo(accidentId: string, photoId: string): Observable<Blob> {
    return this.later(() => {
      const found = this.records.find((r) => r.accidentId === accidentId)?.photos.some((p) => p.photoId === photoId);
      if (!found) {
        return throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'TRIP_ACCIDENT_NOT_FOUND', message: 'TRIP_ACCIDENT_NOT_FOUND' } }));
      }
      return of(new Blob([SAMPLE_PHOTO_SVG], { type: 'image/svg+xml' }));
    });
  }

  private later<T>(fn: () => Observable<T>): Observable<T> {
    return timer(LATENCY_MS).pipe(mergeMap(() => defer(fn)));
  }
}
