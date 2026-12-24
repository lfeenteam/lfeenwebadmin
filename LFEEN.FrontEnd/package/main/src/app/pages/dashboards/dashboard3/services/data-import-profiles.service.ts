import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  ImportProfileDetail, ImportProfilePage, ProfileListQuery, normalizeProfileDetail, normalizeProfilePage,
} from '../pages-d3/data-integration/data-integration.model';

/**
 * «ربط الأعمدة المحفوظ» (TAS-3900), through lfeenAdminAPI's relay of Core's api/admin/data-import-profiles
 * (TAS-3891). DataImportProfiles.View reads, DataImportProfiles.Manage promotes / renames / switches off.
 * Only headers and fields — never a value from a host's file. No delete.
 */
@Injectable({ providedIn: 'root' })
export class DataImportProfilesService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/data-import-profiles`;

  /** Most used first. */
  list(query: ProfileListQuery): Observable<ImportProfilePage> {
    const pageSize = query.pageSize ?? 20;
    let params = new HttpParams()
      .set('scope', query.scope ?? 'all')
      .set('pageNumber', query.pageNumber ?? 1)
      .set('pageSize', pageSize);
    if (query.kind) params = params.set('kind', query.kind);
    if (query.accountId) params = params.set('accountId', query.accountId);
    return this.http.get(this.url, { params }).pipe(map(res => normalizeProfilePage(res, pageSize)));
  }

  get(id: string): Observable<ImportProfileDetail> {
    return this.http.get(`${this.url}/${encodeURIComponent(id)}`).pipe(map(normalizeProfileDetail));
  }

  /** Makes an account's mapping general; a general mapping for the same columns is replaced. */
  promote(id: string, name: string): Observable<ImportProfileDetail> {
    return this.http.post(`${this.url}/${encodeURIComponent(id)}/promote`, { name }).pipe(map(normalizeProfileDetail));
  }

  /** A general mapping only; a field not sent is kept. */
  update(id: string, change: { name?: string; isActive?: boolean }): Observable<ImportProfileDetail> {
    return this.http.put(`${this.url}/${encodeURIComponent(id)}`, change).pipe(map(normalizeProfileDetail));
  }
}
