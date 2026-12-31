import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideDemandMap, RideDemandQuery } from '../interfaces/ride-demand-map.model';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toDemandMap } from '../utils/ride-demand-map-normalize';
import { toOptions } from '../utils/ride-pricing-normalize';

/**
 * TAS-4211: the demand map from the relay api/admin/ride/demand-map (RideTrips.View). Read only.
 * The zone and category names for the filters are best effort: their lists need RideZones.View, and
 * without it the filters stay hidden while the map still shows every zone and category.
 */
export abstract class RideDemandMapApi {
  abstract load(query: RideDemandQuery): Observable<RideDemandMap>;
  /** Active zones only (Ride answers 400 for a stopped one). */
  abstract zones(): Observable<RidePricingOption[]>;
  abstract categories(): Observable<RidePricingOption[]>;
}

@Injectable()
export class RideDemandMapHttpService extends RideDemandMapApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride`;

  load(q: RideDemandQuery): Observable<RideDemandMap> {
    let params = new HttpParams().set('minutes', String(q.minutes));
    if (q.zone) params = params.set('zone', q.zone);
    if (q.category) params = params.set('category', q.category);
    return this.http.get<unknown>(`${this.base}/demand-map`, { params }).pipe(map(toDemandMap));
  }

  zones(): Observable<RidePricingOption[]> {
    return this.http.get<unknown>(`${this.base}/zones`).pipe(
      map((raw) => toOptions(raw, 'code').filter((z) => z.isActive !== false)),
      catchError(() => of([])),
    );
  }

  categories(): Observable<RidePricingOption[]> {
    return this.http.get<unknown>(`${this.base}/vehicle-categories`).pipe(
      map((raw) => toOptions(raw, 'key')),
      catchError(() => of([])),
    );
  }
}
