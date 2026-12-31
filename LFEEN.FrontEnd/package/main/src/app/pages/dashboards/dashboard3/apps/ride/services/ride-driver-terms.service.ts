import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RideDriverTermsAcceptancesPage, RideDriverTermsBody, RideDriverTermsDetail, RideDriverTermsPendingPage, RideDriverTermsSummary,
} from '../interfaces/ride-driver-terms.model';
import {
  toDriverTermsAcceptancesPage, toDriverTermsDetail, toDriverTermsList, toDriverTermsPendingPage,
} from '../utils/ride-driver-terms-normalize';
import { RideTermsAcceptancesFilter, RideTermsFile, termsFileName, withTermsFilter } from '../utils/ride-terms-filters';

/** TAS-3736: what the captain terms pages need. */
export abstract class RideDriverTermsApi {
  abstract list(): Observable<RideDriverTermsSummary[]>;
  abstract get(version: number): Observable<RideDriverTermsDetail | null>;
  abstract create(body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null>;
  abstract update(version: number, body: RideDriverTermsBody): Observable<RideDriverTermsDetail | null>;
  /** Makes the version required from every captain at once; the page confirms before calling. */
  abstract publish(version: number): Observable<RideDriverTermsDetail | null>;
  /** TAS-4145: an empty filter (or none) sends only the page, as before. */
  abstract acceptances(version: number, pageNumber: number, pageSize: number, filter?: RideTermsAcceptancesFilter): Observable<RideDriverTermsAcceptancesPage>;
  /** TAS-4145: every acceptance matching the filter, as one CSV file (logged by the relay). */
  abstract exportAcceptances(version: number, filter?: RideTermsAcceptancesFilter): Observable<RideTermsFile>;
  /** TAS-4145: approved captains who haven't accepted this version (search only, no platform). */
  abstract notAccepted(version: number, pageNumber: number, pageSize: number, search?: string | null): Observable<RideDriverTermsPendingPage>;
  abstract exportNotAccepted(version: number, search?: string | null): Observable<RideTermsFile>;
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

  acceptances(version: number, pageNumber: number, pageSize: number, filter?: RideTermsAcceptancesFilter): Observable<RideDriverTermsAcceptancesPage> {
    const params = withTermsFilter(new HttpParams().set('pageNumber', String(pageNumber)).set('pageSize', String(pageSize)), filter);
    return this.http
      .get<unknown>(`${this.base}/${version}/acceptances`, { params })
      .pipe(map((raw) => toDriverTermsAcceptancesPage(raw, { pageNumber, pageSize })));
  }

  exportAcceptances(version: number, filter?: RideTermsAcceptancesFilter): Observable<RideTermsFile> {
    return this.file(`${this.base}/${version}/acceptances/export`, withTermsFilter(new HttpParams(), filter), `captain-terms-v${version}-acceptances.csv`);
  }

  notAccepted(version: number, pageNumber: number, pageSize: number, search?: string | null): Observable<RideDriverTermsPendingPage> {
    const params = withTermsFilter(new HttpParams().set('pageNumber', String(pageNumber)).set('pageSize', String(pageSize)), { search });
    return this.http
      .get<unknown>(`${this.base}/${version}/not-accepted`, { params })
      .pipe(map((raw) => toDriverTermsPendingPage(raw, { pageNumber, pageSize })));
  }

  exportNotAccepted(version: number, search?: string | null): Observable<RideTermsFile> {
    return this.file(`${this.base}/${version}/not-accepted/export`, withTermsFilter(new HttpParams(), { search }), `captain-terms-v${version}-not-accepted.csv`);
  }

  private file(url: string, params: HttpParams, fallback: string): Observable<RideTermsFile> {
    return this.http
      .get(url, { params, observe: 'response', responseType: 'blob' })
      .pipe(map((res) => ({ blob: res.body ?? new Blob([]), fileName: termsFileName(res.headers.get('Content-Disposition'), fallback) })));
  }
}
