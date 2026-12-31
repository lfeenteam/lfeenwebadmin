import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, forkJoin, map, of, switchMap } from 'rxjs';
import { environment } from 'src/environments/environment';
import { GetHostFaqsParams, HostFaqBulkRequest, HostFaqDto, SaveHostFaqRequest } from '../interfaces/host-faq.model';
import { unwrapEnvelope } from '../interfaces/host-faq-bulk.util';

/**
 * lfeenAdminAPI's relay of Core's api/admin/merchant/faqs (TAS-4121 stage 1 / TAS-4098, REL-1049):
 * the list, add, edit, show/hide, delete, export and bulk all sit on this one path.
 * Permissions: MerchantFaqs.View (list, export) / MerchantFaqs.Manage (every write, bulk).
 */
export const HOST_FAQ_API_PATH = '/api/admin/merchant/faqs';

/** The relay caps pageSize at 100. */
const LIST_PAGE_SIZE = 100;

interface ListPage {
  items: HostFaqDto[];
  totalPages: number;
}

/** `{ items, totalCount, pageNumber, pageSize, totalPages }` — a bare array is read too. */
function toPage(res: unknown): ListPage {
  const body = unwrapEnvelope(res);
  if (Array.isArray(body)) return { items: body as HostFaqDto[], totalPages: 1 };
  if (body && typeof body === 'object') {
    const b = body as { data?: unknown; items?: unknown; totalPages?: unknown };
    const items = Array.isArray(b.items) ? b.items : Array.isArray(b.data) ? b.data : [];
    const totalPages = typeof b.totalPages === 'number' && b.totalPages > 0 ? b.totalPages : 1;
    return { items: items as HostFaqDto[], totalPages };
  }
  return { items: [], totalPages: 1 };
}

@Injectable({ providedIn: 'root' })
export class HostFaqService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}${HOST_FAQ_API_PATH}`;

  /**
   * The whole list — the host FAQ is a few dozen questions (bulk caps it at 200), so the table
   * pages it in the browser and the counts stay exact. Asks for it unpaged (disablePagination);
   * if the relay still pages it, the remaining pages are read and joined.
   */
  getAll(params: GetHostFaqsParams = {}): Observable<HostFaqDto[]> {
    const page = (pageNumber: number) => {
      let httpParams = new HttpParams()
        .set('includeInactive', String(params.includeInactive ?? true))
        .set('disablePagination', 'true')
        .set('pageNumber', String(pageNumber))
        .set('pageSize', String(LIST_PAGE_SIZE));
      if (params.search) httpParams = httpParams.set('search', params.search);
      return this.http.get<unknown>(this.baseUrl, { params: httpParams }).pipe(map(toPage));
    };
    return page(1).pipe(
      switchMap(first => {
        if (first.totalPages <= 1) return of(first.items);
        const rest = Array.from({ length: first.totalPages - 1 }, (_, i) => page(i + 2));
        return forkJoin(rest).pipe(map(pages => [first, ...pages].flatMap(p => p.items)));
      }),
    );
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
