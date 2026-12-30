import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  ApproveDemoLeadRequest,
  DemoLead,
  DemoLeadsPage,
  DemoLeadsQuery,
  RejectDemoLeadRequest,
  UpdateDemoLeadRequest
} from '../interfaces/demo-lead.model';

/**
 * The Admin API passes eqamatik's body as is — some answers may come inside { data }.
 * None of these DTOs has a field named "data", so it is safe to unwrap (as DemoSignupLinksService does).
 */
export function unwrapDemo<T>(res: any): T {
  return res && typeof res === 'object' && res.data != null && typeof res.data === 'object' ? res.data as T : res as T;
}

/** Query params without the empty ones (null / undefined / '' / false). */
export function demoQueryParams(query: object): HttpParams {
  let params = new HttpParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || value === false) return;
    params = params.set(key, String(value));
  });
  return params;
}

// TAS-4104: demo requests from the ads page (api/admin/demo-leads). Like the other demo
// services, the Admin API takes the admin from the token, so adminId/adminName are never sent.
// Writes are never retried automatically.
@Injectable({ providedIn: 'root' })
export class DemoLeadsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/api/admin/demo-leads`;

  list(query: DemoLeadsQuery): Observable<DemoLeadsPage> {
    return this.http.get(this.baseUrl, { params: demoQueryParams(query) })
      .pipe(map(r => unwrapDemo<DemoLeadsPage>(r)));
  }

  /** CSV of the same filters (no paging), up to 5,000 rows. The file name comes from the server when it sends one. */
  export(query: DemoLeadsQuery): Observable<HttpResponse<Blob>> {
    const { pageNumber: _p, pageSize: _s, ...filters } = query;
    return this.http.get(`${this.baseUrl}/export`, {
      params: demoQueryParams(filters),
      observe: 'response',
      responseType: 'blob',
    });
  }

  get(id: string): Observable<DemoLead> {
    return this.http.get(`${this.baseUrl}/${encodeURIComponent(id)}`).pipe(map(r => unwrapDemo<DemoLead>(r)));
  }

  /** Creates the trial account and emails it. Pressing twice answers with the same account. */
  approve(id: string, body: ApproveDemoLeadRequest): Observable<DemoLead> {
    return this.http.post(`${this.baseUrl}/${encodeURIComponent(id)}/approve`, body)
      .pipe(map(r => unwrapDemo<DemoLead>(r)));
  }

  /** Nothing is sent to the customer. */
  reject(id: string, body: RejectDemoLeadRequest): Observable<DemoLead> {
    return this.http.post(`${this.baseUrl}/${encodeURIComponent(id)}/reject`, body)
      .pipe(map(r => unwrapDemo<DemoLead>(r)));
  }

  /** Assignee and/or notes. */
  update(id: string, body: UpdateDemoLeadRequest): Observable<DemoLead> {
    return this.http.patch(`${this.baseUrl}/${encodeURIComponent(id)}`, body)
      .pipe(map(r => unwrapDemo<DemoLead>(r)));
  }
}
