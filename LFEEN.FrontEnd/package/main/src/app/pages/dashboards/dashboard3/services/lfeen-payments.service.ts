import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  CapabilitiesRequest, CreateClientRequest, LimitsRequest, MerchantStatus, MerchantStatusRequest, PayClient,
  PayClientWithSecret, PayMerchant, Reconciliation, ReturnDomain, ReturnDomainStatus, SweepResult,
  UpdateClientRequest, unwrapData, unwrapList,
} from '../pages-d3/lfeen-payments/lfeen-payments.model';

/**
 * TAS-3055: Lfeen Payments through the Admin API relay (TAS-3054), contract v1.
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
