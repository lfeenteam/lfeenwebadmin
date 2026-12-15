import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, catchError, concatMap, from, map, of, switchMap, toArray } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  CapabilitiesRequest, CreateClientRequest, LP_PAGE_SIZE, LimitsRequest, LpListQuery, LpPage, MerchantStatus, MerchantStatusRequest,
  PayClient, PayClientWithSecret, PayEvent, PayEventDetail, PayIntent, PayIntentDetail, PayMerchant, PayRefund, Reconciliation,
  ReturnDomain, ReturnDomainStatus, SweepResult, UpdateClientRequest, lpSearchParam, unwrapData, unwrapList, unwrapPage,
} from '../pages-d3/lfeen-payments/lfeen-payments.model';

/** Extra list filters a page sends as-is (channel, deliveryStatus, type…). */
export type LpExtraFilters = Record<string, string | null | undefined>;

/**
 * TAS-3055: Lfeen Payments through the Admin API relay (TAS-3054), contract v1 + v2 (07/12:
 * merchant pages, payment intents, refunds, events and redelivery).
 * Reads need LfeenPayments.View; writes Merchants.Manage / Clients.Manage / Operations.
 * With the module off every route answers 404 (see isModuleOff).
 * Write calls are never retried: a request that timed out may still have gone through.
 * The one-time secret from createClient / issueSecret is handed to the caller and kept nowhere.
 */
@Injectable({ providedIn: 'root' })
export class LfeenPaymentsService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/admin/lfeen-payments`;

  private id(v: string): string {
    return encodeURIComponent(v);
  }

  /**
   * Why a screen got a bare 404 (no errorCode). With the module off EVERY route answers 404,
   * so if the cheapest read (GET clients) still works the module is on and only this screen's
   * route is missing in the Admin API (e.g. contract v2 routes not relayed yet) — saying
   * "the module is off" then would mislead the admin (QA on TAS-3054, 09/12).
   */
  notFoundReason(): Observable<'off' | 'unavailable'> {
    return this.http.get<unknown>(`${this.url}/clients`).pipe(
      map(() => 'unavailable' as const),
      catchError(() => of('off' as const)),
    );
  }

  /** §6.3 filters: only the ones set are sent; status goes comma-separated. */
  private listParams(q: LpListQuery, extra: LpExtraFilters = {}): HttpParams {
    let p = new HttpParams()
      .set('pageNumber', Math.max(1, q.pageNumber || 1))
      .set('pageSize', q.pageSize ?? LP_PAGE_SIZE);
    const search = lpSearchParam(q.search);
    if (search) p = p.set('search', search);
    if (q.client) p = p.set('client', q.client);
    if (q.merchant) p = p.set('merchant', q.merchant);
    if (q.from) p = p.set('from', q.from);
    if (q.to) p = p.set('to', q.to);
    if (q.status?.length) p = p.set('status', q.status.join(','));
    for (const [k, v] of Object.entries(extra)) if (v) p = p.set(k, v);
    return p;
  }

  private page<T>(path: string, q: LpListQuery, extra?: LpExtraFilters): Observable<LpPage<T> & { legacy: boolean }> {
    return this.http.get<unknown>(`${this.url}/${path}`, { params: this.listParams(q, extra) })
      .pipe(map(r => unwrapPage<T>(r, q)));
  }

  /**
   * Merchants a page at a time (§4.1 v2: pageNumber, status list, search, client, from / to).
   * `legacy` is true when the API still answers the v1 array — the caller then filters locally.
   */
  merchantsPage(q: LpListQuery): Observable<LpPage<PayMerchant> & { legacy: boolean }> {
    return this.page<PayMerchant>('merchants', q);
  }

  /**
   * Every merchant — of one system when `client` (its id) is set — read a page of 100 at a time
   * (§4.1 v2), so a system's screens are no longer capped at the newest 500 of all merchants.
   * Pages are read one after another; a merchant that moved across a page boundary meanwhile
   * is kept once. If the API still answers the v1 array, or the paged call fails, this falls
   * back to the v1 list filtered here — exactly what the screens showed before.
   */
  allMerchants(client?: string | null): Observable<PayMerchant[]> {
    const size = 100;
    const maxPages = 50;
    const mine = (list: PayMerchant[] | null | undefined) =>
      client ? (list ?? []).filter(m => m.clientKey === client) : (list ?? []);
    const query = (pageNumber: number): LpListQuery => ({ pageNumber, pageSize: size, client: client || null });
    const v1 = () => this.merchants(null).pipe(map(mine));

    return this.merchantsPage(query(1)).pipe(
      switchMap(first => {
        if (first.legacy) return of(mine(first.items));
        const pages = Math.min(first.totalPages, maxPages);
        if (pages <= 1) return of(first.items);
        const rest = Array.from({ length: pages - 1 }, (_, i) => i + 2);
        return from(rest).pipe(
          concatMap(n => this.merchantsPage(query(n)).pipe(map(p => p.items))),
          toArray(),
          map(more => [first.items, ...more].flat()),
        );
      }),
      map(list => {
        const seen = new Set<string>();
        return list.filter(m => {
          if (!m?.id) return true;
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
      }),
      catchError(() => v1()),
    );
  }

  // ===== Payments (§7), refunds (§8), events (§9) — contract v2 =====

  paymentIntents(q: LpListQuery, extra?: { channel?: string | null }): Observable<LpPage<PayIntent> & { legacy: boolean }> {
    return this.page<PayIntent>('payment-intents', q, extra);
  }

  /** `id` or pi_… */
  paymentIntent(id: string): Observable<PayIntentDetail> {
    return this.http.get<unknown>(`${this.url}/payment-intents/${this.id(id)}`).pipe(map(r => unwrapData<PayIntentDetail>(r)));
  }

  refunds(q: LpListQuery): Observable<LpPage<PayRefund> & { legacy: boolean }> {
    return this.page<PayRefund>('refunds', q);
  }

  /** `status` here is `deliveryStatus` on the wire (§9.1). */
  events(q: LpListQuery, extra?: { type?: string | null }): Observable<LpPage<PayEvent> & { legacy: boolean }> {
    const { status, ...rest } = q;
    return this.page<PayEvent>('events', rest, { ...extra, deliveryStatus: status?.length ? status.join(',') : null });
  }

  /** `id` or evt_… */
  event(id: string): Observable<PayEventDetail> {
    return this.http.get<unknown>(`${this.url}/events/${this.id(id)}`).pipe(map(r => unwrapData<PayEventDetail>(r)));
  }

  /** A dead-lettered event back to the queue (§9.3). LfeenPayments.Operations. Never retried. */
  redeliverEvent(id: string): Observable<PayEvent> {
    return this.http.post<unknown>(`${this.url}/events/${this.id(id)}/redeliver`, null).pipe(map(r => unwrapData<PayEvent>(r)));
  }

  // ===== Merchants =====

  /** Newest 500 (contract v1: no paging, search or system filter on the server yet). */
  merchants(status?: MerchantStatus | '' | null): Observable<PayMerchant[]> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    return this.http.get<unknown>(`${this.url}/merchants`, { params }).pipe(map(r => unwrapList<PayMerchant>(r)));
  }

  merchant(id: string): Observable<PayMerchant> {
    return this.http.get<unknown>(`${this.url}/merchants/${this.id(id)}`).pipe(map(r => unwrapData<PayMerchant>(r)));
  }

  /** The reply may be the merchant or empty — callers reload when it isn't a merchant. */
  setMerchantStatus(id: string, body: MerchantStatusRequest): Observable<unknown> {
    return this.http.put<unknown>(`${this.url}/merchants/${this.id(id)}/status`, body).pipe(map(r => unwrapData<unknown>(r)));
  }

  setCapabilities(id: string, body: CapabilitiesRequest): Observable<unknown> {
    return this.http.put<unknown>(`${this.url}/merchants/${this.id(id)}/capabilities`, body).pipe(map(r => unwrapData<unknown>(r)));
  }

  /** Halalas. */
  setLimits(id: string, body: LimitsRequest): Observable<unknown> {
    return this.http.put<unknown>(`${this.url}/merchants/${this.id(id)}/limits`, body).pipe(map(r => unwrapData<unknown>(r)));
  }

  /** Answers the whole merchant after the review. A rejection needs a reason. */
  reviewDocument(documentId: string, accept: boolean, reason?: string | null): Observable<PayMerchant> {
    const body = accept ? { accept: true } : { accept: false, reason: reason?.trim() ?? '' };
    return this.http.put<unknown>(`${this.url}/documents/${this.id(documentId)}/review`, body)
      .pipe(map(r => unwrapData<PayMerchant>(r)));
  }

  /** PDF / PNG / JPEG ≤ 10 MB, streamed (no-store). Fetched with the token, so not a plain link. */
  documentFile(documentId: string): Observable<Blob> {
    return this.http.get(`${this.url}/documents/${this.id(documentId)}/file`, { responseType: 'blob' });
  }

  // ===== Connected systems =====

  clients(): Observable<PayClient[]> {
    return this.http.get<unknown>(`${this.url}/clients`).pipe(map(r => unwrapList<PayClient>(r)));
  }

  client(id: string): Observable<PayClient> {
    return this.http.get<unknown>(`${this.url}/clients/${this.id(id)}`).pipe(map(r => unwrapData<PayClient>(r)));
  }

  createClient(body: CreateClientRequest): Observable<PayClientWithSecret> {
    return this.http.post<unknown>(`${this.url}/clients`, body).pipe(map(r => unwrapData<PayClientWithSecret>(r)));
  }

  updateClient(id: string, body: UpdateClientRequest): Observable<unknown> {
    return this.http.put<unknown>(`${this.url}/clients/${this.id(id)}`, body).pipe(map(r => unwrapData<unknown>(r)));
  }

  /** Older keys keep working 24 hours. */
  issueSecret(clientId: string): Observable<PayClientWithSecret> {
    return this.http.post<unknown>(`${this.url}/clients/${this.id(clientId)}/secrets`, null)
      .pipe(map(r => unwrapData<PayClientWithSecret>(r)));
  }

  revokeSecret(clientId: string, secretId: string): Observable<unknown> {
    return this.http.delete<unknown>(`${this.url}/clients/${this.id(clientId)}/secrets/${this.id(secretId)}`)
      .pipe(map(r => unwrapData<unknown>(r)));
  }

  // ===== Return domains =====

  returnDomains(status?: ReturnDomainStatus | '' | null): Observable<ReturnDomain[]> {
    let params = new HttpParams();
    if (status) params = params.set('status', status);
    return this.http.get<unknown>(`${this.url}/return-domains`, { params }).pipe(map(r => unwrapList<ReturnDomain>(r)));
  }

  approveReturnDomain(id: string): Observable<ReturnDomain> {
    return this.http.put<unknown>(`${this.url}/return-domains/${this.id(id)}/approve`, null)
      .pipe(map(r => unwrapData<ReturnDomain>(r)));
  }

  // ===== Operations =====

  /** A Riyadh day (yyyy-MM-dd); the server defaults to today. */
  reconciliation(date: string): Observable<Reconciliation> {
    return this.http.get<unknown>(`${this.url}/reconciliation`, { params: new HttpParams().set('date', date) })
      .pipe(map(r => unwrapData<Reconciliation>(r)));
  }

  sweep(): Observable<SweepResult> {
    return this.http.post<unknown>(`${this.url}/sweep`, null).pipe(map(r => unwrapData<SweepResult>(r) ?? {}));
  }
}
