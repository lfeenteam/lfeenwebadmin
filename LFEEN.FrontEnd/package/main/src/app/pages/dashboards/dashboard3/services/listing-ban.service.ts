import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  BanHistoryResponse,
  ListingBanRefund,
  ListingBanResult,
  ListingKind,
  MarkBanRefundResolvedRequest,
  RefundListFilters,
  RefundListResponse,
  RefundStatus,
} from '../interfaces/listing-ban.model';

@Injectable({ providedIn: 'root' })
export class ListingBanService {
  private http = inject(HttpClient);
  private readonly refundsUrl = `${environment.apiBaseUrl}/api/listing-ban-refunds`;

  private baseUrl(kind: ListingKind, id: string | number): string {
    const resource = kind === 'property' ? 'properties' : 'units';
    return `${environment.apiBaseUrl}/api/${resource}/${id}`;
  }

  ban(kind: ListingKind, id: string | number, reason: string): Observable<ListingBanResult> {
    return this.http.post<ListingBanResult>(`${this.baseUrl(kind, id)}/ban`, { reason });
  }

  // For a property the new reason also propagates to units with bannedByProperty = true.
  updateReason(kind: ListingKind, id: string | number, reason: string): Observable<ListingBanResult> {
    return this.http.put<ListingBanResult>(`${this.baseUrl(kind, id)}/ban`, { reason });
  }

  // Always returns the listing to UnderReview; cancelled bookings don't come back.
  unban(kind: ListingKind, id: string | number): Observable<ListingBanResult> {
    return this.http.post<ListingBanResult>(`${this.baseUrl(kind, id)}/unban`, {});
  }

  // Newest first. pageSize is capped at 100 by the backend.
  getHistory(kind: ListingKind, id: string | number, pageNumber = 1, pageSize = 20): Observable<BanHistoryResponse> {
    const params = new URLSearchParams({ pageNumber: String(pageNumber), pageSize: String(pageSize) });
    return this.http.get<BanHistoryResponse>(`${this.baseUrl(kind, id)}/ban-history?${params}`);
  }

  // ── Refunds ────────────────────────────────────────────────────────────

  /**
   * Omitting status returns every refund. TAS-2552 filters: source (listing ban / merchant
   * or client action), accountId, and sanctionId (opened from a sanction's "view refunds").
   */
  getRefunds(filters: RefundStatus | null | RefundListFilters, pageNumber = 1, pageSize = 20): Observable<RefundListResponse> {
    const f: RefundListFilters = typeof filters === 'object' && filters !== null ? filters : { status: filters };
    const params = new URLSearchParams({ pageNumber: String(pageNumber), pageSize: String(pageSize) });
    if (f.status) params.set('status', f.status);
    if (f.source) params.set('source', f.source);
    if (f.accountId) params.set('accountId', f.accountId);
    if (f.sanctionId != null) params.set('sanctionId', String(f.sanctionId));
    return this.http.get<RefundListResponse>(`${this.refundsUrl}?${params}`);
  }

  // ManualReview only. Returns the refund back in Pending with attempts = 0; the actual
  // attempt runs in the background a few seconds later.
  retryRefund(id: number): Observable<ListingBanRefund> {
    return this.http.post<ListingBanRefund>(`${this.refundsUrl}/${id}/retry`, {});
  }

  // ManualReview only — after it was refunded through the gateway dashboard, or settled
  // without a refund (BUG-1481: a bare note no longer closes it).
  markRefundResolved(id: number, body: MarkBanRefundResolvedRequest): Observable<ListingBanRefund> {
    return this.http.post<ListingBanRefund>(`${this.refundsUrl}/${id}/mark-resolved`, body);
  }
}
