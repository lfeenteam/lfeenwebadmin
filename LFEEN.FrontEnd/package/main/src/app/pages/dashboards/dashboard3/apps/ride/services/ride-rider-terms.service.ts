import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RideRiderTermsAcceptancesPage, RideRiderTermsBody, RideRiderTermsDetail, RideRiderTermsSummary,
} from '../interfaces/ride-rider-terms.model';
import {
  toRiderTermsAcceptancesPage, toRiderTermsDetail, toRiderTermsList,
} from '../utils/ride-rider-terms-normalize';

/** TAS-3815: what the rider terms pages need. */
export abstract class RideRiderTermsApi {
  abstract list(): Observable<RideRiderTermsSummary[]>;
  abstract get(version: number): Observable<RideRiderTermsDetail | null>;
  abstract create(body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null>;
  abstract update(version: number, body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null>;
  /** Makes the version required from every rider at once; the page confirms before calling. */
  abstract publish(version: number): Observable<RideRiderTermsDetail | null>;
  abstract acceptances(version: number, pageNumber: number, pageSize: number): Observable<RideRiderTermsAcceptancesPage>;
}

/**
 * The admin API relay: api/admin/ride/rider-terms (RideTrips.View to read, RideTrips.Manage to
 * write). The relay adds X-Admin-Name and, on publish, confirm: true itself, and logs every write.
 */
@Injectable()
export class RideRiderTermsHttpService extends RideRiderTermsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/rider-terms`;

  list(): Observable<RideRiderTermsSummary[]> {
    return this.http.get<unknown>(this.base).pipe(map(toRiderTermsList));
  }

  get(version: number): Observable<RideRiderTermsDetail | null> {
    return this.http.get<unknown>(`${this.base}/${version}`).pipe(map(toRiderTermsDetail));
  }

  create(body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null> {
    return this.http.post<unknown>(this.base, body).pipe(map(toRiderTermsDetail));
  }

  update(version: number, body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null> {
    return this.http.put<unknown>(`${this.base}/${version}`, body).pipe(map(toRiderTermsDetail));
  }

  publish(version: number): Observable<RideRiderTermsDetail | null> {
    return this.http.post<unknown>(`${this.base}/${version}/publish`, {}).pipe(map(toRiderTermsDetail));
  }

  acceptances(version: number, pageNumber: number, pageSize: number): Observable<RideRiderTermsAcceptancesPage> {
    const params = new HttpParams().set('pageNumber', String(pageNumber)).set('pageSize', String(pageSize));
    return this.http
      .get<unknown>(`${this.base}/${version}/acceptances`, { params })
      .pipe(map((raw) => toRiderTermsAcceptancesPage(raw, { pageNumber, pageSize })));
  }
}
