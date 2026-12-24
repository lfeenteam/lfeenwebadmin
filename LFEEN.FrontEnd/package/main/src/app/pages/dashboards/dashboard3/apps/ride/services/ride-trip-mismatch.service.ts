import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RideMismatchPage, RideMismatchQuery } from '../interfaces/ride-trip-mismatch.model';
import { toMismatchPage } from '../utils/ride-trip-mismatch-normalize';

/** TAS-3734: what the "Car or captain mismatch" tab needs (read-only). */
export abstract class RideTripMismatchApi {
  abstract list(query: RideMismatchQuery): Observable<RideMismatchPage>;
}

/** The admin API relay: GET api/admin/ride/trip-mismatch-reports (RideSupport.View). */
@Injectable()
export class RideTripMismatchHttpService extends RideTripMismatchApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/trip-mismatch-reports`;

  list(q: RideMismatchQuery): Observable<RideMismatchPage> {
    let params = new HttpParams().set('pageNumber', String(q.pageNumber)).set('pageSize', String(q.pageSize));
    if (q.from) params = params.set('from', q.from);
    if (q.to) params = params.set('to', q.to);
    if (q.driverId) params = params.set('driverId', q.driverId);
    if (q.suspendedOnly) params = params.set('suspendedOnly', 'true');
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toMismatchPage(raw, q)));
  }
}
