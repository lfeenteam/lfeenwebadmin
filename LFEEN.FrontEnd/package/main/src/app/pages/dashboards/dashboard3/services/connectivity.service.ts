import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  CalendarFeedHealth,
  CertificationReport,
  ChannelConnection,
  ChannelConnectionKind,
  ChannelConnectionUpdate,
  ChannelIssue,
  ChannelIssuesPage,
  ChannelIssuesQuery,
  ConnectivityPartner,
  FullSyncResponse,
  MappingModeBody,
  MappingModeResult,
  NewPartnerCredential,
  PartnerBody,
  RetryReservationsResponse,
  ShadowComparison,
  SyncRatesResponse,
} from '../interfaces/connectivity.model';

// Admin gateway (lfeenAdminAPI): successful answers come unwrapped (no { success, data });
// a failure is { success: false, message, errorCode, errors? } — branch on errorCode only.
@Injectable({ providedIn: 'root' })
export class ConnectivityService {
  private readonly http = inject(HttpClient);
  private readonly partnersUrl = `${environment.apiBaseUrl}/api/admin/connectivity-partners`;
  private readonly feedsUrl = `${environment.apiBaseUrl}/api/admin/calendar-feeds`;
  private readonly channelsUrl = `${environment.apiBaseUrl}/api/admin/channel-connections`;

  // ── Partners ──────────────────────────────────────────────

  listPartners(): Observable<ConnectivityPartner[]> {
    return this.http.get<ConnectivityPartner[]>(this.partnersUrl).pipe(map(list => list ?? []));
  }

  /** No GET by id on the API: the partner is read out of the list. */
  getPartner(id: string): Observable<ConnectivityPartner | null> {
    return this.listPartners().pipe(map(list => list.find(p => p.id === id) ?? null));
  }

  createPartner(body: PartnerBody): Observable<ConnectivityPartner> {
    return this.http.post<ConnectivityPartner>(this.partnersUrl, body);
  }

  updatePartner(id: string, body: PartnerBody): Observable<ConnectivityPartner> {
    return this.http.put<ConnectivityPartner>(`${this.partnersUrl}/${id}`, body);
  }

  /** The secret is in this answer only (Cache-Control: no-store). */
  createCredential(id: string): Observable<NewPartnerCredential> {
    return this.http.post<NewPartnerCredential>(`${this.partnersUrl}/${id}/credentials`, {});
  }

  revokeCredential(id: string, credentialId: string): Observable<unknown> {
    return this.http.delete(`${this.partnersUrl}/${id}/credentials/${credentialId}`);
  }

  /** The new webhook secret as text — in this answer only. The old one stops at once. */
  rotateWebhookSecret(id: string): Observable<string> {
    return this.http.post<unknown>(`${this.partnersUrl}/${id}/webhook-secret`, {}).pipe(
      map(res => {
        if (typeof res === 'string') return res;
        const body = res as { data?: unknown; secret?: unknown } | null;
        const value = body?.secret ?? body?.data;
        return typeof value === 'string' ? value : '';
      })
    );
  }

  /** How many host links were closed. */
  revokeConnections(id: string): Observable<number> {
    return this.http.post<unknown>(`${this.partnersUrl}/${id}/revoke-connections`, {}).pipe(map(toCount));
  }

  // ── Shadow / Live ─────────────────────────────────────────

  partnerShadow(id: string, days: number): Observable<ShadowComparison[]> {
    const params = new HttpParams().set('days', days);
    return this.http.get<ShadowComparison[]>(`${this.partnersUrl}/${id}/shadow`, { params }).pipe(map(list => list ?? []));
  }

  mappingShadow(mappingId: string, days: number): Observable<ShadowComparison> {
    const params = new HttpParams().set('days', days);
    return this.http.get<ShadowComparison>(`${this.partnersUrl}/mappings/${mappingId}/shadow`, { params });
  }

  setMappingMode(mappingId: string, body: MappingModeBody): Observable<MappingModeResult> {
    return this.http.put<MappingModeResult>(`${this.partnersUrl}/mappings/${mappingId}/mode`, body);
  }

  // ── Certification ─────────────────────────────────────────

  certification(id: string): Observable<CertificationReport> {
    return this.http.get<CertificationReport>(`${this.partnersUrl}/${id}/certification`);
  }

  /** created → modified → cancelled events (source "test") with no real booking. Returns their numbers. */
  sendTestReservations(id: string, mappingId: string): Observable<(string | number)[]> {
    const params = new HttpParams().set('mappingId', mappingId);
    return this.http.post<unknown>(`${this.partnersUrl}/${id}/sandbox/test-reservations`, {}, { params }).pipe(
      map(res => {
        const list = Array.isArray(res) ? res : (res as { data?: unknown })?.data;
        return Array.isArray(list) ? list : [];
      })
    );
  }

  // ── Calendar feeds ────────────────────────────────────────

  calendarHealth(): Observable<CalendarFeedHealth[]> {
    return this.http.get<CalendarFeedHealth[]>(`${this.feedsUrl}/health`).pipe(map(list => list ?? []));
  }

  // ── Channel connections ───────────────────────────────────

  /** The whole list, newest update first (no paging on the API). */
  listConnections(kind: ChannelConnectionKind | null): Observable<ChannelConnection[]> {
    let params = new HttpParams();
    if (kind) params = params.set('kind', kind);
    return this.http.get<ChannelConnection[]>(this.channelsUrl, { params }).pipe(map(list => list ?? []));
  }

  updateConnection(id: string, body: ChannelConnectionUpdate): Observable<ChannelConnection> {
    return this.http.put<ChannelConnection>(`${this.channelsUrl}/${id}`, body);
  }

  syncRates(id: string): Observable<SyncRatesResponse> {
    return this.http.post<SyncRatesResponse>(`${this.channelsUrl}/${id}/sync-rates`, {});
  }

  fullSync(id: string): Observable<FullSyncResponse> {
    return this.http.post<FullSyncResponse>(`${this.channelsUrl}/${id}/full-sync`, {});
  }

  pullReservations(id: string): Observable<{ id: string; externalPropertyId: string | null }> {
    return this.http.post<{ id: string; externalPropertyId: string | null }>(`${this.channelsUrl}/${id}/pull-reservations`, {});
  }

  retryReservations(): Observable<RetryReservationsResponse> {
    return this.http.post<RetryReservationsResponse>(`${this.channelsUrl}/retry-reservations`, {});
  }

  // ── Channel issues ────────────────────────────────────────

  listIssues(query: ChannelIssuesQuery): Observable<ChannelIssuesPage> {
    let params = new HttpParams()
      .set('status', query.status)
      .set('pageNumber', query.pageNumber)
      .set('pageSize', query.pageSize);
    if (query.type) params = params.set('type', query.type);
    if (query.accountId) params = params.set('accountId', query.accountId);
    return this.http.get<unknown>(`${this.channelsUrl}/issues`, { params }).pipe(
      map(res => toIssuesPage(res, query.pageSize))
    );
  }

  resolveIssue(issueId: string, resolution: string, dismiss: boolean): Observable<ChannelIssue> {
    return this.http.post<ChannelIssue>(`${this.channelsUrl}/issues/${issueId}/resolve`, { resolution, dismiss });
  }
}

function toCount(res: unknown): number {
  if (typeof res === 'number') return res;
  const value = (res as { data?: unknown; count?: unknown } | null)?.data ?? (res as { count?: unknown } | null)?.count;
  return typeof value === 'number' ? value : 0;
}

/** Accepts a plain array or a { items, totalCount, totalPages } page. */
function toIssuesPage(res: unknown, pageSize: number): ChannelIssuesPage {
  if (Array.isArray(res)) {
    return { items: res as ChannelIssue[], totalCount: res.length, totalPages: 1 };
  }
  const body = (res ?? {}) as Partial<ChannelIssuesPage> & { data?: unknown };
  const items = Array.isArray(body.items) ? body.items : Array.isArray(body.data) ? (body.data as ChannelIssue[]) : [];
  const totalCount = typeof body.totalCount === 'number' ? body.totalCount : items.length;
  const totalPages = typeof body.totalPages === 'number'
    ? body.totalPages
    : Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)));
  return { items, totalCount, totalPages };
}
