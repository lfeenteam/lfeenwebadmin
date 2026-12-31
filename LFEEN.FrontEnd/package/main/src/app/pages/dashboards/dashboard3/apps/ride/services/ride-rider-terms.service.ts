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
import { RideTermsAcceptancesFilter, RideTermsFile, termsFileName, withTermsFilter } from '../utils/ride-terms-filters';

/** TAS-3815: what the rider terms pages need. */
export abstract class RideRiderTermsApi {
  abstract list(): Observable<RideRiderTermsSummary[]>;
  abstract get(version: number): Observable<RideRiderTermsDetail | null>;
  abstract create(body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null>;
  abstract update(version: number, body: RideRiderTermsBody): Observable<RideRiderTermsDetail | null>;
  /** Makes the version required from every rider at once; the page confirms before calling. */
  abstract publish(version: number): Observable<RideRiderTermsDetail | null>;
  /** TAS-4145: an empty filter (or none) sends only the page, as before. */
  abstract acceptances(version: number, pageNumber: number, pageSize: number, filter?: RideTermsAcceptancesFilter): Observable<RideRiderTermsAcceptancesPage>;
  /** TAS-4145: every acceptance matching the filter, as one CSV file (logged by the relay). */
  abstract exportAcceptances(version: number, filter?: RideTermsAcceptancesFilter): Observable<RideTermsFile>;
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

  acceptances(version: number, pageNumber: number, pageSize: number, filter?: RideTermsAcceptancesFilter): Observable<RideRiderTermsAcceptancesPage> {
    const params = withTermsFilter(new HttpParams().set('pageNumber', String(pageNumber)).set('pageSize', String(pageSize)), filter);
    return this.http
      .get<unknown>(`${this.base}/${version}/acceptances`, { params })
      .pipe(map((raw) => toRiderTermsAcceptancesPage(raw, { pageNumber, pageSize })));
  }

  exportAcceptances(version: number, filter?: RideTermsAcceptancesFilter): Observable<RideTermsFile> {
    return this.http
      .get(`${this.base}/${version}/acceptances/export`, { params: withTermsFilter(new HttpParams(), filter), observe: 'response', responseType: 'blob' })
      .pipe(map((res) => ({
        blob: res.body ?? new Blob([]),
        fileName: termsFileName(res.headers.get('Content-Disposition'), `rider-terms-v${version}-acceptances.csv`),
      })));
  }
}
