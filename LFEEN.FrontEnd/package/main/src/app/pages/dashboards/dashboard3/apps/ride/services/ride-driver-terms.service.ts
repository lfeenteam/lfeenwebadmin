import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RideDriverTermsAcceptancesPage, RideDriverTermsBody, RideDriverTermsDetail, RideDriverTermsSummary,
} from '../interfaces/ride-driver-terms.model';
import {
  toDriverTermsAcceptancesPage, toDriverTermsDetail, toDriverTermsList,
} from '../utils/ride-driver-terms-normalize';

/** TAS-3736: what the captain terms pages need. */
export abstract class RideDriverTermsApi {
  abstract list(): Observable<RideDriverTermsSummary[]>;
  abstract get(version: number): Observable<RideDriverTermsDetail | null>;
  abstract create(body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null>;
  abstract update(version: number, body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null>;
  /** Makes the version required from every captain at once; the page confirms before calling. */
  abstract publish(version: number): Observable<RideDriverTermsDetail | null>;
  abstract acceptances(version: number, pageNumber: number, pageSize: number): Observable<RideDriverTermsAcceptancesPage>;
}

/**
 * The admin API relay: api/admin/ride/driver-terms (RideDrivers.View to read, RideDrivers.Review to
 * write). The relay adds X-Admin-Name and, on publish, confirm: true itself.
 */
@Injectable()
export class RideDriverTermsHttpService extends RideDriverTermsApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/driver-terms`;

  list(): Observable<RideDriverTermsSummary[]> {
    return this.http.get<unknown>(this.base).pipe(map(toDriverTermsList));
  }

  get(version: number): Observable<RideDriverTermsDetail | null> {
    return this.http.get<unknown>(`${this.base}/${version}`).pipe(map(toDriverTermsDetail));
  }

  create(body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null> {
    return this.http.post<unknown>(this.base, body).pipe(map(toDriverTermsDetail));
  }

  update(version: number, body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null> {
    return this.http.put<unknown>(`${this.base}/${version}`, body).pipe(map(toDriverTermsDetail));
  }

  publish(version: number): Observable<RideDriverTermsDetail | null> {
    return this.http.post<unknown>(`${this.base}/${version}/publish`, {}).pipe(map(toDriverTermsDetail));
  }

  acceptances(version: number, pageNumber: number, pageSize: number): Observable<RideDriverTermsAcceptancesPage> {
    const params = new HttpParams().set('pageNumber', String(pageNumber)).set('pageSize', String(pageSize));
    return this.http
      .get<unknown>(`${this.base}/${version}/acceptances`, { params })
      .pipe(map((raw) => toDriverTermsAcceptancesPage(raw, { pageNumber, pageSize })));
  }
}
