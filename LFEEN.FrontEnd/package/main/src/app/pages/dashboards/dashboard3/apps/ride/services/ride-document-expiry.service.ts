import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideExpiryPage, RideExpiryQuery } from '../interfaces/ride-admin-screens.model';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toExpiryPage } from '../utils/ride-admin-screens-normalize';
import { toOptions } from '../utils/ride-pricing-normalize';

/**
 * TAS-3728 (A-012): the captains' documents that expired or expire within N days, read from the relay
 * api/admin/ride/document-expiry (RideDrivers.View). Read only: the API has no reminder route, so the
 * page sends none (the background reminders at 30 and 7 days, TAS-3479, keep running on the server).
 */
export abstract class RideDocumentExpiryApi {
  abstract list(query: RideExpiryQuery): Observable<RideExpiryPage>;
  /** City names for the filter. Best effort: the list needs RideZones.View; without it, codes are shown. */
  abstract zones(): Observable<RidePricingOption[]>;
}

@Injectable()
export class RideDocumentExpiryHttpService extends RideDocumentExpiryApi {
  private http = inject(HttpClient);
  private url = `${environment.apiBaseUrl}/api/admin/ride/document-expiry`;
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;

  list(q: RideExpiryQuery): Observable<RideExpiryPage> {
    let params = new HttpParams().set('withinDays', String(q.withinDays));
    if (q.type) params = params.set('type', q.type);
    if (q.city) params = params.set('city', q.city);
    if (q.pageNumber) params = params.set('pageNumber', String(q.pageNumber));
    if (q.pageSize) params = params.set('pageSize', String(q.pageSize));
    return this.http.get<unknown>(this.url, { params }).pipe(map(toExpiryPage));
  }

  zones(): Observable<RidePricingOption[]> {
    return this.http.get<unknown>(this.zonesUrl).pipe(map((raw) => toOptions(raw, 'code')), catchError(() => of([])));
  }
}
