import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import { GetHostFaqsParams, HostFaqBulkRequest, HostFaqDto, SaveHostFaqRequest } from '../interfaces/host-faq.model';
import { unwrapEnvelope } from '../interfaces/host-faq-bulk.util';

/**
 * lfeenAdminAPI's relay of Core's api/admin/merchant/faqs (TAS-4121 stage 1, Alaa).
 * Same convention as the service app relay (Core api/admin/service/faqs → /api/service/faqs).
 * If the relay lands under another path, this constant is the only line to change.
 */
export const HOST_FAQ_API_PATH = '/api/merchant/faqs';

/** The list: a bare array, or a paged envelope `{ data | items, ... }` — read either way. */
function toList(res: unknown): HostFaqDto[] {
  const body = unwrapEnvelope(res);
  if (Array.isArray(body)) return body as HostFaqDto[];
  if (body && typeof body === 'object') {
    const b = body as { data?: unknown; items?: unknown };
    if (Array.isArray(b.data)) return b.data as HostFaqDto[];
    if (Array.isArray(b.items)) return b.items as HostFaqDto[];
  }
  return [];
}

@Injectable({ providedIn: 'root' })
export class HostFaqService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}${HOST_FAQ_API_PATH}`;

  /**
   * The whole list in one call (disablePagination) — the host FAQ is a few dozen questions
   * (bulk caps it at 200), so the table pages it in the browser and the counts stay exact.
   */
  getAll(params: GetHostFaqsParams = {}): Observable<HostFaqDto[]> {
    let httpParams = new HttpParams()
      .set('includeInactive', String(params.includeInactive ?? true))
      .set('disablePagination', 'true');
    if (params.search) httpParams = httpParams.set('search', params.search);
    return this.http.get<unknown>(this.baseUrl, { params: httpParams }).pipe(map(toList));
  }

  create(body: SaveHostFaqRequest): Observable<HostFaqDto> {
    return this.http.post<unknown>(this.baseUrl, body).pipe(map(res => unwrapEnvelope(res) as HostFaqDto));
  }

  update(id: string, body: SaveHostFaqRequest): Observable<HostFaqDto> {
    return this.http.put<unknown>(`${this.baseUrl}/${id}`, body).pipe(map(res => unwrapEnvelope(res) as HostFaqDto));
  }

  setActive(id: string, isActive: boolean): Observable<HostFaqDto> {
    return this.http
      .patch<unknown>(`${this.baseUrl}/${id}/active`, { isActive })
      .pipe(map(res => unwrapEnvelope(res) as HostFaqDto));
  }

  /** Soft delete on the server. */
  delete(id: string): Observable<boolean> {
    return this.http.delete<unknown>(`${this.baseUrl}/${id}`).pipe(map(() => true));
  }

  /**
   * GET export as raw text, so the downloaded file is exactly what the server sent
   * (the backup to go back to: upload it with replace).
   */
  exportRaw(): Observable<string> {
    return this.http.get(`${this.baseUrl}/export`, { responseType: 'text' });
  }

  /** POST bulk — a preview (dryRun: true) or the real run (dryRun: false). */
  bulk(body: HostFaqBulkRequest): Observable<unknown> {
    return this.http.post<unknown>(`${this.baseUrl}/bulk`, body);
  }
}
